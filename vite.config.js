import { deleteAsset, downloadDisposition, readAsset, saveAsset, serveAsset, usesS3 } from './server/asset-store.js'
import { bindDataContext, checkDataStore, DataConflictError, initializeDataStore, readData, withDataContext, writeData, writeDataBatch } from './server/data-store.js'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { sanitizeDocument, sanitizeDocumentPreservingSrcdoc, validateImportUrl, fetchPublicUrl, readLimitedText, documentCsp } from './server/security.js'
import { createClientIpResolver } from './server/client-ip.js'
import { previewContentSecurityPolicy } from './server/content-security-policy.js'
import fs from 'node:fs'
import path from 'node:path'
import TurndownService from 'turndown'
import { marked } from 'marked'
import { PAY_CURRENCY_CODES, PAY_CURRENCIES_WITHOUT_DECIMALS } from './src/payCurrencies.js'
import { PAY_INCIDENT_OPERATIONS, PAY_INCIDENT_SEVERITIES, PAY_INCIDENT_STATUSES, PAY_INCIDENT_TYPES } from './src/payIncidentTypes.js'
import { TOTP_RESET_REASONS } from './src/userSecurity.js'

const comunicadosFile = path.resolve(process.cwd(), 'data/comunicados.json')
const configFile = path.resolve(process.cwd(), 'data/site-config.json')
const simulatorConfigFile = path.resolve(process.cwd(), 'data/simulator-config.json')
const usuariosFile = path.resolve(process.cwd(), 'data/usuarios.json')
const payCasinosFile = path.resolve(process.cwd(), 'data/pay-casinos.json')
const payCasesFile = path.resolve(process.cwd(), 'data/pay-cases.json')
const payIncidentsFile = path.resolve(process.cwd(), 'data/pay-incidents.json')
const deletedPayCasesFile = path.resolve(process.cwd(), 'data/pay-casos-eliminados.json')
const payCaseChangeRequestsFile = path.resolve(process.cwd(), 'data/pay-casos-solicitudes.json')
const payGuidesFile = path.resolve(process.cwd(), 'data/pay-guides.json')
const notificationsFile = path.resolve(process.cwd(), 'data/notificaciones.json')
const portalsFile = path.resolve(process.cwd(), 'data/portales.json')
const modulesFile = path.resolve(process.cwd(), 'data/modulos.json')
const userSessionHistoryFile = path.resolve(process.cwd(), 'data/usuarios-sesiones.json')
const userLoginAttemptsFile = path.resolve(process.cwd(), 'data/usuarios-intentos-acceso.json')
const userDeletionHistoryFile = path.resolve(process.cwd(), 'data/usuarios-bajas.json')
const userSecurityAuditFile = path.resolve(process.cwd(), 'data/usuarios-auditoria-seguridad.json')
const userDeletionReasons = new Set([
  'Finalización de la relación laboral.', 'Finalización del contrato de prestación de servicios.',
  'Cambio de empresa o institución.', 'Error en el registro del usuario.', 'Cuenta creada por error.',
  'Uso indebido de credenciales.', 'Actividad sospechosa en la cuenta.', 'Incumplimiento de políticas de seguridad.',
  'Detección de fraude.', 'Incumplimiento de políticas internas.', 'Solicitud de baja por parte del administrador.',
  'Suspensión definitiva por decisión institucional.', 'Migración a una nueva cuenta.', 'Error de configuración.',
  'Unificación de cuentas.', 'Cuenta de prueba o temporal que ya no se necesita.',
])
const walletCallAudiosFile = path.resolve(process.cwd(), 'data/wallet-call-audios.json')
const authSessions = new Map()
const pendingTotpSecrets = new Map()
const pendingPasswordRecoveries = new Map()
const authActionAttempts = new Map()
const acceptedTotpSteps = new Map()
const scryptAsync = promisify(scrypt)
const loginAttempts = new Map()
const LOGIN_WINDOW = 15 * 60 * 1000
const PASSWORD_MAX_AGE = 30 * 24 * 60 * 60 * 1000
const resolveClientIp = createClientIpResolver(process.env.ORBITAL_TRUSTED_PROXY_HOST)
let activeLogins = 0

async function revokeUserSessions(username) {
  for (const [token, session] of authSessions) {
    if (session.username !== username) continue
    await closeUserSession(session, 'Credenciales o permisos modificados')
    authSessions.delete(token)
  }
}

async function issueSession(user, response, request) {
  for (const [token, session] of authSessions) {
    if (session.expiresAt <= Date.now()) {
      await closeUserSession(session, 'Sesión vencida')
      authSessions.delete(token)
    }
  }
  const token = randomBytes(32).toString('hex')
  const session = { username: user.username, expiresAt: Date.now() + 8 * 60 * 60 * 1000, historyId: randomBytes(12).toString('hex') }
  const history = await readUserSessionHistory()
  history.push({ id: session.historyId, username: user.username, displayName: String(user.displayName || user.name || user.username), role: user.role, loginAt: new Date().toISOString(), logoutAt: null, logoutReason: null })
  await writeData(userSessionHistoryFile, history.slice(-5000))
  authSessions.set(token, session)
  const isHttps = Boolean(request.socket?.encrypted || String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https')
  response.setHeader('Set-Cookie', `orbital_admin_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${isHttps ? '; Secure' : ''}`)
}

function allowLogin(key, limit) {
  const now = Date.now()
  for (const [entry, state] of loginAttempts) if (state.until <= now) loginAttempts.delete(entry)
  if (!loginAttempts.has(key)) {
    if (loginAttempts.size >= 10000) return false
    loginAttempts.set(key, { count: 0, until: now + LOGIN_WINDOW })
  }
  return ++loginAttempts.get(key).count <= limit
}

function allowAuthAction(key, limit = 5) {
  const now = Date.now()
  for (const [entry, state] of authActionAttempts) if (state.until <= now) authActionAttempts.delete(entry)
  let state = authActionAttempts.get(key)
  if (!state) {
    if (authActionAttempts.size >= 10000) return false
    state = { count: 0, until: now + LOGIN_WINDOW }
    authActionAttempts.set(key, state)
  }
  state.count++
  return state.count <= limit
}

async function verifyLoginPassword(password, storedHash) {
  const [salt, hex] = String(storedHash || '').split(':')
  const expected = Buffer.from(hex || '', 'hex')
  // Unknown accounts perform the same expensive operation to reduce enumeration.
  const actual = await scryptAsync(password, salt || 'orbital-invalid-user', 64)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

async function readUserSessionHistory() {
  try {
    const history = await readData(userSessionHistoryFile)
    return Array.isArray(history) ? history : []
  } catch { return [] }
}

async function readUserLoginAttempts() {
  try {
    const attempts = await readData(userLoginAttemptsFile)
    return Array.isArray(attempts) ? attempts : []
  } catch { return [] }
}

async function recordFailedLogin({ username, result, blockType = null, blockedUntil = null }) {
  const attempts = await readUserLoginAttempts()
  attempts.push({ id: randomBytes(12).toString('hex'), username: String(username || '').trim() || '(vacío)', attemptedAt: new Date().toISOString(), result, blockType, blockedUntil })
  await writeData(userLoginAttemptsFile, attempts.slice(-5000))
}

async function recordUserSecurityAudit(users, entry) {
  const history = await readData(userSecurityAuditFile)
  history.push({ id: randomBytes(12).toString('hex'), occurredAt: new Date().toISOString(), ...entry })
  await writeDataBatch([[usuariosFile, users], [userSecurityAuditFile, history.slice(-5000)]])
}

async function closeUserSession(session, logoutReason = 'Cierre de sesión') {
  if (!session?.historyId) return
  const history = await readUserSessionHistory()
  const entry = history.find((item) => item.id === session.historyId)
  if (entry && !entry.logoutAt) {
    entry.logoutAt = new Date().toISOString()
    entry.logoutReason = logoutReason
    await writeData(userSessionHistoryFile, history.slice(-5000))
  }
  session.historyId = null
}

async function closeOrphanedUserSessions() {
  const history = await readUserSessionHistory()
  const timestamp = new Date().toISOString()
  let changed = false
  for (const entry of history) {
    if (!entry.logoutAt) {
      entry.logoutAt = timestamp
      entry.logoutReason = 'Cierre por reinicio del servidor'
      changed = true
    }
  }
  if (changed) await writeData(userSessionHistoryFile, history.slice(-5000))
}

function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

async function verifyPassword(password, storedHash) {
  const [salt, expectedHex] = String(storedHash || '').split(':')
  if (!salt || !expectedHex) return false
  const expected = Buffer.from(expectedHex, 'hex')
  const actual = await scryptAsync(password, salt, expected.length)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

async function readCustomModuleIds() {
  try {
    const modules = await readData(modulesFile)
    return Array.isArray(modules) ? modules.map((module) => module?.id).filter((id) => typeof id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(id)) : []
  } catch { return [] }
}

async function readUsers() {
  const users = await readData(usuariosFile)
  let changed = false
  const allowedProjects = new Set(['wallet', 'pay', ...(await readCustomModuleIds())])
  for (const user of users) {
    if (user.password) {
      user.passwordHash = hashPassword(user.password)
      delete user.password
      changed = true
    }
    user.failedAttempts = Number.isInteger(user.failedAttempts) ? user.failedAttempts : 0
    if (!Number.isFinite(Date.parse(user.passwordChangedAt))) { user.passwordChangedAt = new Date().toISOString(); changed = true }
    const mustSetEmail = !String(user.email || '').trim()
    if (Boolean(user.mustSetEmail) !== mustSetEmail) { user.mustSetEmail = mustSetEmail; changed = true }
    if (!Number.isInteger(user.lockoutLevel) || user.lockoutLevel < 0) { user.lockoutLevel = 0; changed = true }
    user.locked = Boolean(user.locked)
    user.blockedByAdmin = Boolean(user.blockedByAdmin)
    if (user.permanentLock !== Boolean(user.permanentLock || user.blockedByAdmin)) changed = true
    user.permanentLock = Boolean(user.permanentLock || user.blockedByAdmin)
    if (user.locked && !user.permanentLock && !user.lockedUntil) { user.permanentLock = true; changed = true }
    if (user.permanentLock) user.locked = true
    if (user.lockedUntil !== null && user.lockedUntil !== undefined && !Number.isFinite(Date.parse(user.lockedUntil))) { user.lockedUntil = null; changed = true }
    else if (user.lockedUntil === undefined) { user.lockedUntil = null; changed = true }
    if (!Array.isArray(user.projects)) {
      // Legacy profiles without an explicit grant receive no agent access.
      user.projects = []
      changed = true
    } else {
      const projects = user.projects.filter((project) => allowedProjects.has(project))
      if (projects.length !== user.projects.length) changed = true
      user.projects = projects
    }
  }
  if (changed) await writeData(usuariosFile, users)
  return users
}

function clearExpiredLockout(user) {
  if (!user?.locked || user.permanentLock || user.blockedByAdmin || !user.lockedUntil || Date.parse(user.lockedUntil) > Date.now()) return false
  user.failedAttempts = 0
  user.locked = false
  user.lockedUntil = null
  return true
}

async function registerFailedPassword(user, users) {
  user.failedAttempts = (Number.isInteger(user.failedAttempts) ? user.failedAttempts : 0) + 1
  let blockType = null
  let blockedUntil = null
  let result = 'Credenciales incorrectas'
  if (user.failedAttempts >= 3) {
    user.failedAttempts = 0
    user.lockoutLevel = (Number.isInteger(user.lockoutLevel) ? user.lockoutLevel : 0) + 1
    user.locked = true
    if (user.lockoutLevel === 1) {
      blockType = 'temporal'
      blockedUntil = new Date(Date.now() + 5 * 60 * 1000).toISOString()
      result = 'Bloqueo temporal por 3 intentos fallidos (5 minutos)'
    } else if (user.lockoutLevel === 2) {
      blockType = 'temporal'
      blockedUntil = new Date(Date.now() + 10 * 60 * 1000).toISOString()
      result = 'Segundo bloqueo temporal por 3 intentos fallidos (10 minutos)'
    } else {
      user.permanentLock = true
      result = 'Bloqueo permanente tras reincidir en intentos fallidos'
      blockType = 'permanente'
    }
    user.lockedUntil = blockedUntil
    await revokeUserSessions(user.username)
  } else {
    result = `Credenciales incorrectas (${user.failedAttempts}/3)`
  }
  await writeData(usuariosFile, users)
  await recordFailedLogin({ username: user.username, result, blockType, blockedUntil })
  return { locked: user.locked, permanent: user.permanentLock, blockedUntil }
}

function localTotpBypassEnabled(request) {
  return process.env.ORBITAL_LOCAL_TOTP_BYPASS === 'true'
    && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request?.socket?.remoteAddress)
}

function safeUser(user, request) {
  const publicUser = { ...user }
  delete publicUser.password
  delete publicUser.passwordHash
  delete publicUser.sessionToken
  delete publicUser.totpSecret
  delete publicUser.totpLastStep
  publicUser.totpEnabled = Boolean(user.totpSecret)
  publicUser.totpExemptLocally = localTotpBypassEnabled(request)
  return publicUser
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function encodeBase32(bytes) {
  let bits = 0, value = 0, out = ''
  for (const byte of bytes) { value = (value << 8) | byte; bits += 8; while (bits >= 5) { out += BASE32[(value >>> (bits - 5)) & 31]; bits -= 5 } }
  if (bits) out += BASE32[(value << (5 - bits)) & 31]
  return out
}
function decodeBase32(value) {
  let bits = 0, buffer = 0
  const out = []
  for (const char of String(value).toUpperCase().replace(/=+$/,'')) { const digit = BASE32.indexOf(char); if (digit < 0) throw new Error('Clave OTP inválida.'); buffer = (buffer << 5) | digit; bits += 5; if (bits >= 8) { out.push((buffer >>> (bits - 8)) & 255); bits -= 8 } }
  return Buffer.from(out)
}
function totp(secret, timestamp = Date.now()) {
  const counter = Math.floor(timestamp / 30000)
  const message = Buffer.alloc(8); message.writeBigUInt64BE(BigInt(counter))
  const digest = createHmac('sha1', decodeBase32(secret)).update(message).digest()
  const offset = digest[digest.length - 1] & 15
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0')
}
function verifyTotp(secret, code) {
  if (!/^\d{6}$/.test(String(code || ''))) return null
  const actual = Buffer.from(String(code))
  const currentStep = Math.floor(Date.now() / 30000)
  for (const drift of [-1, 0, 1]) {
    const step = currentStep + drift
    const expected = Buffer.from(totp(secret, step * 30000))
    if (timingSafeEqual(actual, expected)) return step
  }
  return null
}
function acceptFreshTotpStep(username, step, savedStep = 0) {
  if (!Number.isInteger(step) || step <= Math.max(Number(savedStep) || 0, acceptedTotpSteps.get(username) || 0)) return false
  acceptedTotpSteps.set(username, step)
  if (acceptedTotpSteps.size > 10000) {
    const oldestAllowed = Math.floor(Date.now() / 30000) - 3
    for (const [user, accepted] of acceptedTotpSteps) if (accepted < oldestAllowed) acceptedTotpSteps.delete(user)
  }
  return true
}
function totpEncryptionKey() {
  const value = process.env.ORBITAL_TOTP_ENCRYPTION_KEY || ''
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new Error('Configurá ORBITAL_TOTP_ENCRYPTION_KEY con 32 bytes aleatorios en hexadecimal para usar OTP.')
  return Buffer.from(value, 'hex')
}
function encryptTotpSecret(secret) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', totpEncryptionKey(), iv)
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join(':')
}
function decryptTotpSecret(value) {
  const [iv, tag, encrypted] = String(value || '').split(':')
  if (!iv || !tag || !encrypted) return ''
  const decipher = createDecipheriv('aes-256-gcm', totpEncryptionKey(), Buffer.from(iv, 'hex'))
  decipher.setAuthTag(Buffer.from(tag, 'hex'))
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'hex')), decipher.final()]).toString('utf8')
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    let body = ''
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > 64 * 1024 * 1024) return reject(new Error('Solicitud demasiado grande.'))
      body += chunk
    })
    request.on('end', () => {
      try { resolve(JSON.parse(body || '{}')) } catch (error) { reject(error) }
    })
    request.on('error', reject)
  })
}

async function currentSessionUser(request) {
  const token = request.headers.cookie?.match(/(?:^|;\s*)orbital_admin_session=([^;]+)/)?.[1]
  const session = token && authSessions.get(token)
  if (!session || session.expiresAt <= Date.now()) {
    if (token) {
      await closeUserSession(session, 'Sesión vencida')
      authSessions.delete(token)
    }
    return null
  }
  const user = (await readUsers()).find((item) => item.username === session.username)
  if (!user || user.locked || user.blockedByAdmin) {
    await closeUserSession(session, 'Sesión invalidada')
    authSessions.delete(token)
    return null
  }
  return { ...user, sessionToken: token }
}

async function persistUpload(response, namespace, filename, bytes) {
  try {
    await saveAsset(namespace, filename, bytes)
    return true
  } catch (error) {
    console.error('Error al guardar un archivo:', error.name)
    sendJson(response, 503, { error: 'No se pudo guardar el archivo. Volvé a intentar.' })
    return false
  }
}

function sendJson(response, status, data) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify(data))
}

async function readNotifications() {
  try {
    const notifications = await readData(notificationsFile)
    return Array.isArray(notifications) ? notifications : []
  } catch { return [] }
}

async function saveNotifications(notifications) {
  await writeData(notificationsFile, notifications.slice(-500))
}

async function publishNotifications(events, actor) {
  if (!events.length) return
  const author = String(actor?.displayName || actor?.name || actor?.username || 'Administración')
  const timestamp = new Date().toISOString()
  const notifications = await readNotifications()
  notifications.push(...events.map((event) => ({
    id: randomBytes(12).toString('hex'),
    ...event,
    author,
    createdAt: timestamp,
    readBy: [],
  })))
  await saveNotifications(notifications)
}

function plainText(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim()
}

const payGuideHtmlName = (html) => createHash('sha256').update(html).digest('hex') + '.html'
const validPayGuideHtml = (filename) => typeof filename === 'string' && /^[a-f0-9]{64}\.html$/.test(filename)

async function storePayGuideHtml(guides, previousGuides) {
  const previousObjects = new Set(previousGuides.map((guide) => guide.htmlObject))
  const stored = []
  for (const { htmlObject: _ignored, htmlDownloadUrl: _download, ...guide } of guides) {
    if (usesS3 && guide.htmlDocument) {
      const html = sanitizeDocument(guide.htmlDocument)
      const filename = payGuideHtmlName(html)
      if (!previousObjects.has(filename)) {
        await saveAsset('pay-guide-documents', `generated/${filename}`, html, 'text/plain; charset=utf-8')
        previousObjects.add(filename)
      }
      guide.htmlObject = filename
      delete guide.htmlDocument
    }
    stored.push(guide)
  }
  return stored
}

async function hydratePayGuideHtml(guides) {
  const result = []
  for (const { htmlObject, ...guide } of guides) {
    if (validPayGuideHtml(htmlObject)) {
      const html = await readAsset('pay-guide-documents', `generated/${htmlObject}`)
      if (!html) throw new Error('No se encontró el HTML de la guía.')
      guide.htmlDocument = html.toString('utf8')
      guide.htmlDownloadUrl = `/api/pay/guia-html/${htmlObject}`
    }
    result.push(guide)
  }
  return result
}

async function recordGuideChanges(previousGuides, nextGuides, actor) {
  const previous = new Map((previousGuides || []).map((guide) => [String(guide.id), guide]))
  const next = new Map((nextGuides || []).map((guide) => [String(guide.id), guide]))
  const events = []
  for (const [id, guide] of next) {
    const oldGuide = previous.get(id)
    const signature = (item) => createHash('sha256').update(JSON.stringify({ title: item.title, kind: item.kind, description: item.description, steps: item.steps, content: item.content, htmlDocument: item.htmlObject || (item.htmlDocument ? payGuideHtmlName(sanitizeDocument(item.htmlDocument)) : ''), sourceUrl: item.sourceUrl, attachment: item.attachment })).digest('hex')
    if (!oldGuide) events.push({ project: 'pay', title: `Nueva guía: ${guide.title}`, summary: `${actor?.displayName || actor?.name || 'Administración'} agregó una guía de Orbital Pay.`, href: `/orbital-pay/guia/${encodeURIComponent(id)}` })
    else if (signature(oldGuide) !== signature(guide)) events.push({ project: 'pay', title: `Guía actualizada: ${guide.title}`, summary: `${actor?.displayName || actor?.name || 'Administración'} modificó una guía de Orbital Pay.`, href: `/orbital-pay/guia/${encodeURIComponent(id)}` })
  }
  for (const [id, guide] of previous) {
    if (!next.has(id)) events.push({ project: 'pay', title: `Guía eliminada: ${guide.title}`, summary: `${actor?.displayName || actor?.name || 'Administración'} eliminó una guía de Orbital Pay.`, href: '/orbital-pay#documentacion' })
  }
  await publishNotifications(events, actor)
}

async function recordWalletDocumentChanges(previousConfig, nextConfig, actor) {
  const documents = (config) => (config?.categories || []).flatMap((category) => (category.documents || []).map((document) => ({ category, document, key: `${category.target}:${document.id || document.title}` })))
  const previous = new Map(documents(previousConfig).map((item) => [item.key, item]))
  const next = new Map(documents(nextConfig).map((item) => [item.key, item]))
  const events = []
  const signature = (document) => createHash('sha256').update(JSON.stringify({ title: document.title, url: document.url, content: document.content, originalHtmlUrl: document.originalHtmlUrl })).digest('hex')
  for (const [key, item] of next) {
    const oldItem = previous.get(key)
    const title = item.document.title || 'Documento'
    if (!oldItem) events.push({ project: 'wallet', title: `Nueva guía: ${title}`, summary: `Se agregó una guía en ${item.category.title || 'Orbital Wallet'}.`, href: `/${item.category.target}` })
    else if (signature(oldItem.document) !== signature(item.document)) events.push({ project: 'wallet', title: `Guía actualizada: ${title}`, summary: `Se modificó una guía en ${item.category.title || 'Orbital Wallet'}.`, href: `/${item.category.target}` })
  }
  for (const [key, item] of previous) {
    if (!next.has(key)) events.push({ project: 'wallet', title: `Guía eliminada: ${item.document.title || 'Documento'}`, summary: `Se eliminó una guía de ${item.category.title || 'Orbital Wallet'}.`, href: `/${item.category.target}` })
  }
  await publishNotifications(events, actor)
}

async function recordCommunicationChanges(previousItems, nextItems, actor) {
  const keyFor = (item) => String(item.id || item.publishedAt || `${item.project || 'wallet'}:${item.date || ''}:${item.time || ''}`)
  const previous = new Map((previousItems || []).map((item, index) => [keyFor(item, index), item]))
  const next = new Map((nextItems || []).map((item, index) => [keyFor(item, index), item]))
  const events = []
  const signature = (item) => createHash('sha256').update(JSON.stringify({ message: item.message, project: item.project, publishedAt: item.publishedAt, date: item.date, time: item.time })).digest('hex')
  for (const [key, item] of next) {
    const oldItem = previous.get(key)
    const project = item.project === 'pay' ? 'pay' : 'wallet'
    const message = plainText(item.message).slice(0, 100)
    const label = project === 'pay' ? 'Orbital Pay' : 'Orbital Wallet'
    if (!oldItem) events.push({ project, title: `Nuevo comunicado · ${label}`, summary: message || 'Se publicó un nuevo comunicado.', href: project === 'pay' ? '/orbital-pay/comunicados/anteriores' : '/comunicados/anteriores' })
    else if (signature(oldItem) !== signature(item)) events.push({ project, title: `Comunicado actualizado · ${label}`, summary: message || 'Se modificó un comunicado.', href: project === 'pay' ? '/orbital-pay/comunicados/anteriores' : '/comunicados/anteriores' })
  }
  for (const [key, item] of previous) {
    if (next.has(key)) continue
    const project = item.project === 'pay' ? 'pay' : 'wallet'
    const label = project === 'pay' ? 'Orbital Pay' : 'Orbital Wallet'
    events.push({ project, title: `Comunicado eliminado · ${label}`, summary: plainText(item.message).slice(0, 100) || 'Se eliminó un comunicado.', href: project === 'pay' ? '/orbital-pay/comunicados/anteriores' : '/comunicados/anteriores' })
  }
  await publishNotifications(events, actor)
}

function slugifyDocumentTitle(title) {
  return title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

function monedaSegunCasino(casino) {
  if (PAY_CURRENCY_CODES.includes(casino?.currency)) return casino.currency
  const name = typeof casino === 'string' ? casino : casino?.name
  const normalized = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  if (normalized.includes('paraguay')) return 'PYG'
  if (normalized.includes('argentina')) return 'ARS'
  return ''
}

function montoUsaDecimales(currency) {
  return !PAY_CURRENCIES_WITHOUT_DECIMALS.includes(currency)
}

function htmlSoloLectura(html) {
  return String(html || '')
    .replace(/<a\b(?=[^>]*>)[^>]*>[\s\S]*?\b(?:editar|edit)\b[\s\S]*?<\/a\s*>/gi, '')
    .replace(/<(button|input|textarea|select)\b[^>]*>[\s\S]*?\b(?:editar|edit)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<button\b[^>]*>(?:(?!<\/button>)[\s\S]){0,1000}?(?:guardar(?:\s+una)?\s+copia|imprimir(?:\s*\/\s*pdf)?|save\s+copy|print)(?:(?!<\/button>)[\s\S]){0,1000}?<\/button>/gi, '')
    .replace(/\scontenteditable(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '')
    .replace(/<\/head>/i, '<style>@media print{html,body{display:none!important}}</style></head>')
}

function documentoHtmlCompleto(content, title) {
  const source = String(content || '')
  if (/<html\b/i.test(source)) return source
  const safeTitle = String(title || 'Documento').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title><style>body{margin:0;background:#100d13;color:#f5edf1;font-family:Arial,sans-serif;line-height:1.65}.orbital-import-wrap{max-width:1120px;margin:0 auto;padding:36px 28px 72px}h1,h2,h3{line-height:1.3}img{max-width:100%;height:auto;object-fit:contain}a{color:#ff748a}table{max-width:100%;border-collapse:collapse}td,th{padding:8px;border:1px solid #594452}@media(max-width:700px){.orbital-import-wrap{padding:22px 16px 48px}}</style></head><body><main class="orbital-import-wrap">${source}</main></body></html>`
}

async function guardarHtmlImportado(categoryTarget, title, html, preserveHtml = false) {
  const safeFileKey = createHash('sha256').update(`${categoryTarget}:${title}:${html}`).digest('hex').slice(0, 24)
  const safeHtml = preserveHtml ? sanitizeDocumentPreservingSrcdoc(String(html)) : sanitizeDocument(htmlSoloLectura(html))
  await saveAsset('document-assets', `importados/${safeFileKey}.html`, safeHtml, 'text/plain; charset=utf-8')
  return `/document-assets/importados/${safeFileKey}.html`
}

function limpiarCapturasSinReferencia(config) {
  const assetRoot = path.resolve(process.cwd(), 'public', 'document-assets')
  if (!fs.existsSync(assetRoot)) return

  const markdown = [
    config.faqContent || '',
    ...(config.categories || []).flatMap((category) => (category.documents || []).map((document) => document.content || '')),
  ].join('\n')
  const referencedAssets = [
    ...[...markdown.matchAll(/\/document-assets\/[^)\s"'<>]+/g)].map(([source]) => source),
    ...(config.categories || []).flatMap((category) => (category.documents || []).map((document) => document.originalHtmlUrl || '')),
  ]
  const references = new Set(referencedAssets.map((source) => (
    path.resolve(process.cwd(), 'public', source.slice(1))
  )))

  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        visit(fullPath)
      } else if (!references.has(fullPath)) {
        fs.unlinkSync(fullPath)
      }
    }
  }
  visit(assetRoot)
}

async function importarTextoDocumento(url, title) {
  const source = new URL(url)
  const sourceHost = source.hostname
  if (source.protocol !== 'https:') {
    throw new Error('El enlace debe usar HTTPS.')
  }

  let fetchUrl = url
  if (source.hostname === 'docs.google.com') {
    const documentId = source.pathname.match(/^\/document\/d\/([^/]+)/)?.[1]
    if (!documentId) {
      throw new Error('El enlace no corresponde a un Google Doc.')
    }
    fetchUrl = `https://docs.google.com/document/d/${documentId}/export?format=html`
  } else if (!source.hostname.endsWith('.p.clickup-attachments.com')) {
    throw new Error('Solo se importan enlaces de Google Docs o adjuntos ClickUp.')
  }

  const response = await fetchPublicUrl(fetchUrl, { signal: AbortSignal.timeout(60000) })
  const sourceText = await readLimitedText(response)
  if (!response.ok) {
    throw new Error(`El origen respondió ${response.status}.`)
  }
  if (!sourceText.trim()) {
    throw new Error('El documento está vacío o no se pudo exportar.')
  }
  if (sourceText.includes('Accede a tu cuenta de Google') || sourceText.includes('Debes acceder para ver este contenido')) {
    throw new Error('El documento requiere iniciar sesión en Google.')
  }

  const slug = slugifyDocumentTitle(title)
  const importedImages = new Map()
  if (sourceHost.endsWith('.p.clickup-attachments.com') && /<\s*html\b/i.test(sourceText)) {
    await saveAsset('document-assets', `${slug}/original.html`, sanitizeDocument(sourceText), 'text/plain; charset=utf-8')
  }
  const turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-' })
  turndown.remove(['script', 'style', 'svg', 'button', 'nav'])
  turndown.addRule('removeEmbeddedImageLinks', {
    filter(node) {
      return node.nodeName === 'A' && /^data:image\//i.test(node.getAttribute('href') || '')
    },
    replacement(content) {
      return content
    },
  })
  turndown.addRule('localImages', {
    filter: 'img',
    replacement(content, node) {
      const source = node.getAttribute('src') || ''
      const className = node.getAttribute('class') || ''
      const altText = node.getAttribute('alt') || ''
      const styleHeight = Number(node.getAttribute('style')?.match(/height\s*:\s*([\d.]+)px/i)?.[1] || 0)
      if (className.split(/\s+/).some((name) => name === 'absolute' || name.includes('logo')) || /logo|orbital/i.test(altText)) {
        return ''
      }
      if (sourceHost === 'docs.google.com' && styleHeight > 0 && styleHeight <= 100) {
        return ''
      }

      const dataImage = source.match(/^data:image\/(png|jpe?g|webp|gif);base64,([\s\S]+)$/i)
      if (dataImage) {
        const extension = dataImage[1].toLowerCase().replace('jpeg', 'jpg')
        const imageBytes = Buffer.from(dataImage[2], 'base64')
        if (!imageBytes.length) return ''

        const hash = createHash('sha256').update(imageBytes).digest('hex').slice(0, 16)
        const filename = `${hash}.${extension}`
        importedImages.set(filename, imageBytes)
        const alt = node.getAttribute('alt') || content || `Captura de ${title}`
        return `![${alt}](/document-assets/${slug}/${filename})\n`
      }

      if (/^https:\/\//i.test(source)) {
        const alt = node.getAttribute('alt') || content || `Captura de ${title}`
        return `![${alt}](${source})\n`
      }
      return ''
    },
  })
  const markdown = turndown.turndown(sourceText).trim()
  const textWithoutImages = markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/[\s#*_`>|-]/g, '')
  if (textWithoutImages.length < 50) {
    throw new Error('El enlace no contiene texto ni capturas de pasos para integrar.')
  }
  for (const [filename, bytes] of importedImages) await saveAsset('document-assets', `${slug}/${filename}`, bytes)
  return markdown
}

async function validarUrlImportable(value) {
  return (await validateImportUrl(value)).url
}

async function guardarImagenGuia(bytes, contentType, slug) {
  const extension = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' })[contentType.split(';')[0].toLowerCase()]
  if (!extension || !bytes.length || bytes.length > 5 * 1024 * 1024) return ''
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 20)
  await saveAsset('document-assets', `pay-guides/${slug}/${hash}.${extension}`, bytes)
  return `/document-assets/pay-guides/${slug}/${hash}.${extension}`
}

async function descargarImagenGuia(value, slug) {
  let url = await validarUrlImportable(value)
  let response
  for (let redirect = 0; redirect <= 4; redirect += 1) {
    response = await fetchPublicUrl(url, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { Accept: 'image/png,image/jpeg,image/webp,image/gif' } })
    if (![301, 302, 303, 307, 308].includes(response.status)) break
    const location = response.headers.get('location')
    if (!location || redirect === 4) return ''
    url = await validarUrlImportable(new URL(location, url).toString())
  }
  if (!response?.ok || !/^image\/(png|jpeg|webp|gif)(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) return ''
  if (Number(response.headers.get('content-length') || 0) > 5 * 1024 * 1024) return ''
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 5 * 1024 * 1024) {
      await reader.cancel()
      return ''
    }
    chunks.push(Buffer.from(value))
  }
  return guardarImagenGuia(Buffer.concat(chunks), response.headers.get('content-type') || '', slug)
}

async function importarGuiaDesdeUrl(value) {
  let url = await validarUrlImportable(value)
  const originalUrl = url.toString()
  let googleDocumentId = ''
  let urlsToTry = [url]
  if (url.hostname === 'docs.google.com') {
    googleDocumentId = url.pathname.match(/^\/document\/d\/([^/]+)/)?.[1] || ''
    if (!googleDocumentId) throw new Error('El enlace de Google Docs no corresponde a un documento.')
    const exportUrl = await validarUrlImportable(`https://docs.google.com/document/d/${googleDocumentId}/export?format=html`)
    const mobileUrl = await validarUrlImportable(`https://docs.google.com/document/d/${googleDocumentId}/mobilebasic`)
    const publishedUrl = await validarUrlImportable(`https://docs.google.com/document/d/${googleDocumentId}/pub?embedded=true`)
    urlsToTry = /\/pub(?:\/|$)/.test(url.pathname) ? [url, mobileUrl, exportUrl] : [exportUrl, mobileUrl, publishedUrl]
  }

  let response
  for (let candidateIndex = 0; candidateIndex < urlsToTry.length; candidateIndex += 1) {
    url = urlsToTry[candidateIndex]
    for (let redirect = 0; redirect <= 5; redirect += 1) {
      response = await fetchPublicUrl(url, { redirect: 'manual', signal: AbortSignal.timeout(25000), headers: { Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9' } })
      if (![301, 302, 303, 307, 308].includes(response.status)) break
      const location = response.headers.get('location')
      if (!location || redirect === 5) throw new Error('El enlace tiene demasiadas redirecciones o no se pudo abrir.')
      url = await validarUrlImportable(new URL(location, url).toString())
    }
    if (![401, 403, 404].includes(response.status) || candidateIndex === urlsToTry.length - 1) break
  }
  if (!response?.ok) {
    if (googleDocumentId && [401, 403, 404].includes(response.status)) throw new Error('Google no permitió leer el documento. Debe estar disponible sin iniciar sesión (Compartir → Acceso general → Cualquier persona con el enlace, como lector) o publicado en la web.')
    throw new Error(`No se pudo abrir el enlace (respuesta ${response?.status || 'desconocida'}).`)
  }
  const contentType = response.headers.get('content-type') || ''
  if (!/text\/(html|plain)|application\/(xhtml\+xml|pdf)/i.test(contentType)) throw new Error('El enlace no contiene una página o documento de texto compatible. Probá con una página pública o Google Docs compartido.')
  const declaredSize = Number(response.headers.get('content-length') || 0)
  if (declaredSize > 50 * 1024 * 1024) throw new Error('La página supera el límite de 50 MB.')
  if (/application\/pdf/i.test(contentType)) throw new Error('Este enlace apunta a un PDF. Para extraer su contenido, importá el archivo PDF desde el formulario.')
  const chunks = []
  let totalSize = 0
  const reader = response.body?.getReader()
  if (!reader) throw new Error('No se pudo leer el contenido del documento.')
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    totalSize += value.byteLength
    if (totalSize > 50 * 1024 * 1024) {
      await reader.cancel()
      throw new Error('La página supera el límite de 50 MB.')
    }
    chunks.push(Buffer.from(value))
  }
  const sourceText = Buffer.concat(chunks).toString('utf8')
  if (!sourceText.trim()) throw new Error('El documento no contiene información para importar.')
  if (sourceText.length > 50 * 1024 * 1024) throw new Error('La página supera el límite de 50 MB.')
  if (/Accede a tu cuenta de Google|Debes acceder para ver este contenido|Sign in to continue/i.test(sourceText)) throw new Error('El documento requiere iniciar sesión para poder leerlo.')

  const title = sourceText.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
    || sourceText.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]
    || decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || 'Documento importado').replace(/[-_]/g, ' ')
  const cleanText = (value) => String(value || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/\s+/g, ' ').trim()
  const cleanTitle = cleanText(title).slice(0, 200)
  const description = cleanText(sourceText.match(/<meta\s+(?:name|property)=["'](?:description|og:description)["']\s+content=["']([^"']*)/i)?.[1]
    || sourceText.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1]).slice(0, 600)
  const documentSlug = slugifyDocumentTitle(cleanTitle).slice(0, 100) || createHash('sha256').update(originalUrl).digest('hex').slice(0, 16)
  const imageSources = [...sourceText.matchAll(/<img\b[^>]*>/gi)].map(([tag]) => tag.match(/\bsrc\s*=\s*(["'])(.*?)\1/i)?.[2]?.replace(/&amp;/gi, '&')).filter(Boolean)
  const imageUrls = [...new Set(imageSources.filter((image) => !image.startsWith('data:')).map((image) => {
    try { return new URL(image, url).toString() } catch { return '' }
  }).filter(Boolean))]
  const importedImages = new Map()
  for (const image of imageSources.filter((source) => source.startsWith('data:'))) {
    const dataImage = image.match(/^data:image\/(png|jpe?g|webp|gif);base64,([\s\S]+)$/i)
    if (dataImage) {
      const type = `image/${dataImage[1].toLowerCase().replace('jpeg', 'jpg').replace('jpg', 'jpeg')}`
      const localImage = await guardarImagenGuia(Buffer.from(dataImage[2], 'base64'), type, documentSlug)
      if (localImage) importedImages.set(image, localImage)
    }
  }
  let nextImage = 0
  const workers = Array.from({ length: Math.min(4, imageUrls.length) }, async () => {
    while (nextImage < imageUrls.length) {
      const imageUrl = imageUrls[nextImage++]
      try {
        const imported = await descargarImagenGuia(imageUrl, documentSlug)
        if (imported) importedImages.set(imageUrl, imported)
      } catch { /* Se conserva el enlace remoto de la imagen si el sitio bloquea su descarga. */ }
    }
  })
  await Promise.all(workers)
  let content
  if (contentType.includes('text/plain')) {
    content = `<p>${sourceText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')).join('</p><p>')}</p>`
  } else {
    const body = sourceText.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] || sourceText
    content = body
      .replace(/<(script|style|svg|button|nav|noscript|header|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<(?:iframe|object|embed)\b[^>]*>[\s\S]*?<\/(?:iframe|object)\s*>/gi, '')
      .replace(/<img\b[^>]*>/gi, (tag) => {
        const source = tag.match(/\bsrc\s*=\s*(["'])(.*?)\1/i)?.[2]?.replace(/&amp;/gi, '&') || ''
        if (!source) return ''
        let imageKey = source
        if (!source.startsWith('data:')) {
          try { imageKey = new URL(source, url).toString() } catch { return '' }
        }
        const imageUrl = importedImages.get(imageKey) || imageKey
        return tag.replace(/\bsrc\s*=\s*(["']).*?\1/i, `src="${imageUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`)
      })
  }
  content = content.trim().slice(0, 100000)
  const excerpt = cleanText(content.replace(/<img\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ')).slice(0, 600)
  if (excerpt.length < 30) throw new Error('No se encontró suficiente texto visible para reconocer el documento.')
  const searchable = `${cleanTitle} ${description} ${excerpt}`.toLowerCase()
  const kind = /pol[ií]tic|policy|normativa/.test(searchable) ? 'Política'
    : /manual|handbook/.test(searchable) ? 'Manual'
      : /procedimiento|procedure|instructivo|paso a paso/.test(searchable) ? 'Procedimiento'
        : /proceso|workflow|flujo/.test(searchable) ? 'Proceso' : 'Documentación'
  const steps = []
  const imageCount = (content.match(/<img\b/gi) || []).length
  const htmlDocument = sourceText.length <= 2 * 1024 * 1024
    ? sourceText
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<img\b[^>]*>/gi, (tag) => {
        const source = tag.match(/\bsrc\s*=\s*(["'])(.*?)\1/i)?.[2]?.replace(/&amp;/gi, '&') || ''
        if (!source) return ''
        let resolved = source
        if (!source.startsWith('data:')) {
          try { resolved = new URL(source, url).toString() } catch { return '' }
        }
        const localImage = importedImages.get(resolved) || importedImages.get(source)
        const safeSource = localImage || resolved
        return tag.replace(/\bsrc\s*=\s*(["']).*?\1/i, `src="${safeSource.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`)
      })
    : ''
  return { title: cleanTitle, kind, description: description || excerpt, steps, content, htmlDocument, imageCount, sourceUrl: originalUrl }
}

function comunicadosApi() {
  return {
    name: 'comunicados-api',
    async configureServer(server) {
      await initializeDataStore()
      await withDataContext(closeOrphanedUserSessions)
      server.middlewares.use((_request, _response, next) => withDataContext(next))

      const cleanExpiredWalletCallAudios = async () => withDataContext(async () => {
        const records = await readData(walletCallAudiosFile)
        if (!Array.isArray(records) || !records.length) return
        const cutoff = new Date()
        cutoff.setUTCMonth(cutoff.getUTCMonth() - 3)
        const deletedIds = new Set()
        for (const record of records) {
          const uploadedAt = Date.parse(record?.uploadedAt || '')
          if (!Number.isFinite(uploadedAt) || uploadedAt >= cutoff.getTime() || !/^[a-f0-9]{32}\.(mp3|wav|m4a|aac|ogg|flac)$/.test(record.fileName || '')) continue
          try {
            await deleteAsset('wallet-call-audios', record.fileName)
            deletedIds.add(record.id)
          } catch (error) {
            console.error('No se pudo eliminar una grabación vencida:', error.name)
          }
        }
        if (deletedIds.size) await writeData(walletCallAudiosFile, records.filter((record) => !deletedIds.has(record.id)))
      })
      const runWalletAudioCleanup = () => cleanExpiredWalletCallAudios().catch((error) => {
        console.error('No se pudieron limpiar las grabaciones vencidas:', error.name)
      })
      void runWalletAudioCleanup()
      const walletAudioCleanupTimer = setInterval(runWalletAudioCleanup, 24 * 60 * 60 * 1000)
      walletAudioCleanupTimer.unref?.()
      server.httpServer?.once('close', () => clearInterval(walletAudioCleanupTimer))

      const use = (route, handler) => {
        if (typeof route === 'function') {
          handler = route
          route = '/'
        }
        server.middlewares.use(route, (request, response, next) => {
          Promise.resolve(handler(request, response, next)).catch((error) => {
            if (response.headersSent) return response.destroy()
            if (error instanceof DataConflictError) return sendJson(response, 409, { error: error.message })
            console.error('Error al atender la solicitud de Orbital Wallet:', error.name)
            return sendJson(response, 503, { error: 'No se pudo completar la solicitud.' })
          })
        })
      }
      use(async (request, response, next) => {
        let pathname
        try { pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname) }
        catch { return sendJson(response, 400, { error: 'Dirección inválida.' }) }
        response.setHeader('X-Content-Type-Options', 'nosniff')
        response.setHeader('X-Frame-Options', 'SAMEORIGIN')
        response.setHeader('Referrer-Policy', 'same-origin')
        if (/(?:^|\/)(?:data|\.git|\.env(?:\.[^/]*)?)(?:\/|$)/i.test(pathname)) return sendJson(response, 404, { error: 'No encontrado.' })
        if (pathname.startsWith('/public/') || pathname.startsWith('/dist/') || (pathname.startsWith('/@fs/') && pathname.includes('/document-assets/'))) return sendJson(response, 404, { error: 'No encontrado.' })
        if (pathname.startsWith('/api/')) response.setHeader('Cache-Control', 'private, no-store')
        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
          const origin = request.headers.origin
          if (origin) {
            let originHost
            try { originHost = new URL(origin).host } catch { /* rejected below */ }
            if (originHost !== request.headers.host) return sendJson(response, 403, { error: 'Origen no permitido.' })
          }
          const limit = pathname.startsWith('/api/auth/') ? 8192 : pathname === '/api/wallet/llamadas-audio' ? 320 * 1024 * 1024 : 64 * 1024 * 1024
          const abort = (status, message) => {
            request.removeAllListeners('data')
            request.removeAllListeners('end')
            response.setHeader('Connection', 'close')
            sendJson(response, status, { error: message })
            response.once('finish', () => request.destroy())
            request.resume()
          }
          if (Number(request.headers['content-length']) > limit) return abort(413, 'La solicitud supera el tamaño permitido.')
          let size = 0
          let rejected = false
          const emit = request.emit
          // Inspect bytes without starting flow before async authorization finishes.
          request.emit = function (event, ...args) {
            if (rejected && ['data', 'end'].includes(event)) return false
            if (event === 'data') {
              size += args[0].length
              if (size > limit && !response.writableEnded) {
                rejected = true
                abort(413, 'La solicitud supera el tamaño permitido.')
                return false
              }
            }
            return emit.call(this, event, ...args)
          }
          request.setTimeout(30000, () => {
            if (!response.writableEnded) abort(408, 'La solicitud tardó demasiado.')
          })
        }
        const actor = await currentSessionUser(request)
        const isDocumentAsset = pathname.startsWith('/document-assets/')
        const isOrbitalStudioPage = pathname === '/orbital-studio.html'
        const isProtectedApi = pathname.startsWith('/api/') && !['/api/auth/session', '/api/auth/logout', '/api/auth/change-password', '/api/auth/recover-password/verify', '/api/auth/recover-password/complete'].includes(pathname)
        if (isOrbitalStudioPage) {
          response.setHeader('Cache-Control', 'private, no-store')
          if (!['GET', 'HEAD'].includes(request.method)) return sendJson(response, 405, { error: 'Método no permitido.' })
          if (!actor) {
            response.writeHead(302, { Location: '/admin', 'Cache-Control': 'private, no-store' })
            return response.end()
          }
          if (actor.role !== 'administrador') return sendJson(response, 403, { error: 'Orbital Studio está disponible solo para administración.' })
          if (actor.mustChangePassword || actor.mustSetEmail || (!actor.totpSecret && !localTotpBypassEnabled(request))) return sendJson(response, 403, { error: 'Completá la configuración de seguridad de tu cuenta para abrir Orbital Studio.' })
        }
        if (actor?.mustChangePassword && (isDocumentAsset || isProtectedApi)) return sendJson(response, 403, { error: 'Cambiá tu contraseña temporal para continuar.' })
        if (actor?.mustSetEmail && isProtectedApi && pathname !== '/api/auth/profile-email') return sendJson(response, 403, { error: 'Asociá un correo electrónico para continuar.' })
        if (actor && !actor.totpSecret && !localTotpBypassEnabled(request) && (isDocumentAsset || isProtectedApi) && !['/api/auth/profile-email', '/api/auth/totp/setup'].includes(pathname)) return sendJson(response, 403, { error: 'Configurá Google Authenticator para continuar.' })
        if (!isDocumentAsset) return next()
        if (!actor) return sendJson(response, 401, { error: 'Iniciá sesión para acceder al documento.' })
        if (!['GET', 'HEAD'].includes(request.method)) return sendJson(response, 405, { error: 'Método no permitido.' })
        // Serve the persistent volume in preview too, and protect pre-existing files.
        const filename = pathname.slice('/document-assets/'.length)
        if (filename.startsWith('pay-guides/') && actor.role !== 'administrador' && !actor.projects?.includes('pay')) {
          return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        }
        if (filename.includes('\\') || /[\x00-\x1f\x7f]/.test(filename) ||
            filename.split('/').some((part) => !part || part === '.' || part === '..')) {
          return sendJson(response, 404, { error: 'Documento no encontrado.' })
        }
        response.setHeader('Cache-Control', 'private, no-store')
        response.setHeader('Content-Security-Policy', documentCsp)
        const extension = path.extname(filename).toLowerCase()
        const mime = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.css': 'text/css', '.woff': 'font/woff', '.woff2': 'font/woff2' }[extension] || 'application/octet-stream'
        if (['.htm', '.html', '.svg', '.css', '.woff', '.woff2'].includes(extension)) {
          const bytes = await readAsset('document-assets', filename)
          if (!bytes) return sendJson(response, 404, { error: 'Documento no encontrado.' })
          response.setHeader('Content-Type', mime)
          const html = bytes.toString('utf8')
          const body = ['.htm', '.html'].includes(extension)
            ? (filename.startsWith('importados/') ? sanitizeDocumentPreservingSrcdoc(html) : sanitizeDocument(html))
            : bytes
          return response.end(request.method === 'HEAD' ? undefined : body)
        }
        const served = await serveAsset(response, 'document-assets', filename, {
          contentType: mime, disposition: mime === 'application/octet-stream' ? 'attachment' : undefined,
          head: request.method === 'HEAD',
        })
        if (!served) return sendJson(response, 404, { error: 'Documento no encontrado.' })
      })
      use(async (request, response, next) => {
        const method = String(request.method || 'GET').toUpperCase()
        if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return next()
        const pathname = String(request.url || '').split('?')[0]
        if (!pathname.startsWith('/api/')) return next()
        if (['/api/auth/login', '/api/auth/logout'].includes(pathname)) return next()
        const actor = await currentSessionUser(request)
        if (actor?.role !== 'administrador') return next()
        const endpointConfirmsPassword = (
          (pathname === '/api/pay/guias' && ['PUT', 'DELETE'].includes(method))
          || (pathname === '/api/pay/guia-url' && method === 'POST')
          || (pathname === '/api/pay/guia-archivo' && method === 'POST')
          || (pathname === '/api/wallet/llamadas-audio' && method === 'POST')
          || (pathname === '/api/documentos/importar-individual' && method === 'POST')
        )
        if (endpointConfirmsPassword) return next()
        let password = ''
        try { password = decodeURIComponent(String(request.headers['x-admin-password'] || '')) }
        catch { return sendJson(response, 400, { error: 'La contraseña de confirmación no es válida.' }) }
        if (!await verifyPassword(password, actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
        return next()
      })

      use('/api/health', async (request, response, next) => {
        if (request.method !== 'GET') return next()
        await checkDataStore()
        return sendJson(response, 200, { status: 'ok' })
      })

      use('/api/simulator-config', async (request, response, next) => {
        const actor = await currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('wallet'))) return sendJson(response, 403, { error: 'Acceso denegado.' })
        if (request.method === 'GET') {
          try {
            const config = await readData(simulatorConfigFile)
            return sendJson(response, 200, config)
          } catch {
            return sendJson(response, 500, { error: 'No se pudo leer la configuración del simulador.' })
          }
        }
        if (request.method !== 'POST') return next()
        if ((await currentSessionUser(request))?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        let body = ''
        let tooLarge = false
        request.on('data', (chunk) => {
          if (body.length + chunk.length > 2 * 1024 * 1024) tooLarge = true
          else if (!tooLarge) body += chunk
        })
        request.on('end', bindDataContext(async () => {
          if (tooLarge) return sendJson(response, 413, { error: 'La configuración supera el tamaño permitido.' })
          try {
            const config = JSON.parse(body)
            if (!config || !Array.isArray(config.ios) || !Array.isArray(config.android)) return sendJson(response, 400, { error: 'La configuración debe incluir funciones de iOS y Android.' })
            await readData(simulatorConfigFile)
            await writeData(simulatorConfigFile, config)
            return sendJson(response, 200, { ok: true })
          } catch {
            return sendJson(response, 400, { error: 'No se pudo guardar la configuración del simulador.' })
          }
        }))
      })

      use('/api/config', async (request, response, next) => {
        if (request.method === 'GET') {
          const actor = await currentSessionUser(request)
          if (!actor) return sendJson(response, 401, { error: 'Iniciá sesión para continuar.' })
          const stored = await readData(configFile)
          const brandingKeys = ['logoUrl', 'backgroundColor', 'backgroundImage', 'payLogoUrl', 'payBackgroundColor', 'payBackgroundImage', 'mainLogoUrl']
          const allowed = actor.role === 'administrador' || actor.projects?.includes('wallet')
          const configText = JSON.stringify(allowed ? stored : { ...Object.fromEntries(brandingKeys.map((key) => [key, stored[key]])), categories: [], processes: [], faqContent: '', faqUrl: '' })
          const etag = `"${createHash('sha256').update(configText).digest('hex')}"`
          response.setHeader('ETag', etag)
          if (request.headers['if-none-match'] === etag) {
            response.statusCode = 304
            response.end()
            return
          }
          response.setHeader('Content-Type', 'application/json')
          response.end(configText)
          return
        }

        if (request.method === 'POST') {
          const actor = await currentSessionUser(request)
          if (actor?.role !== 'administrador') return sendJson(response, 403, { ok: false, error: 'Acceso denegado.' })
          let body = ''
          request.on('data', (chunk) => {
            body += chunk
          })
          request.on('end', bindDataContext(async () => {
            try {
              const config = JSON.parse(body)
              const previousConfig = await readData(configFile)
              await writeData(configFile, config)
              await recordWalletDocumentChanges(previousConfig, config, actor)
              response.setHeader('Content-Type', 'application/json')
              response.end(JSON.stringify({ ok: true }))
            } catch {
              response.statusCode = 400
              response.end(JSON.stringify({ ok: false }))
            }
          }))
          return
        }

        next()
      })

      const canUsePay = async (request) => {
        const user = await currentSessionUser(request)
        return user && (user.role === 'administrador' || user.projects?.includes('pay'))
      }

      use('/api/wallet/llamadas-audio/archivo', async (request, response, next) => {
        if (!['GET', 'HEAD'].includes(request.method)) return next()
        const actor = await currentSessionUser(request)
        if (!actor) return sendJson(response, 401, { error: 'Iniciá sesión para acceder a la grabación.' })
        if (actor.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede escuchar y descargar grabaciones.' })
        const id = new URL(request.url, 'http://localhost').searchParams.get('id') || ''
        const record = (await readData(walletCallAudiosFile)).find((item) => item.id === id)
        if (!record || !/^[a-f0-9]{32}\.(mp3|wav|m4a|aac|ogg|flac)$/.test(record.fileName)) return sendJson(response, 404, { error: 'Grabación no encontrada.' })
        const mode = new URL(request.url, 'http://localhost').searchParams.get('download') === '1' ? 'attachment' : 'inline'
        const contentType = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac' }[path.extname(record.fileName).slice(1)]
        if (!await serveAsset(response, 'wallet-call-audios', record.fileName, { contentType, disposition: downloadDisposition(mode, record.originalName), head: request.method === 'HEAD', rangeHeader: request.headers.range || '' })) return sendJson(response, 404, { error: 'Grabación no encontrada.' })
      })

      use('/api/wallet/llamadas-audio', async (request, response, next) => {
        if (!['GET', 'POST'].includes(request.method)) return next()
        const relativePath = String(request.url || '').split('?')[0]
        if (relativePath && relativePath !== '/') return next()
        const actor = await currentSessionUser(request)
        if (!actor) return sendJson(response, 401, { error: 'Iniciá sesión para acceder a las grabaciones.' })
        if (actor.role !== 'administrador' && !actor.projects?.includes('wallet')) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Wallet.' })
        const readRecords = async () => {
          const items = await readData(walletCallAudiosFile)
          return Array.isArray(items) ? items : []
        }
        if (request.method === 'GET') {
          const records = await readRecords()
          return sendJson(response, 200, actor.role === 'administrador' ? records : records.filter((item) => item.uploadedBy === actor.username))
        }
        if (actor.role !== 'administrador' && actor.role !== 'agente') return sendJson(response, 403, { error: 'No tenés permiso para guardar grabaciones.' })
        let details
        try { details = JSON.parse(decodeURIComponent(String(request.headers['x-call-details'] || ''))) }
        catch { return sendJson(response, 400, { error: 'Los datos del cliente no son válidos.' }) }
        const name = String(details.name || '').trim()
        const idNumber = String(details.idNumber || '').trim()
        const phone = String(details.phone || '').trim()
        const email = String(details.email || '').trim()
        if (!name || !idNumber || !phone || !email || name.length > 160 || idNumber.length > 40 || phone.length > 40 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(response, 400, { error: 'Completá correctamente los datos del cliente.' })
        let originalName = 'grabacion.wav'
        try { originalName = decodeURIComponent(String(request.headers['x-file-name'] || 'grabacion.wav').slice(0, 540)) } catch { /* use a safe fallback */ }
        originalName = path.basename(originalName).replace(/[\r\n]/g, '_').slice(0, 180)
        if (!originalName.toLowerCase().endsWith('.wav')) return sendJson(response, 415, { error: 'Seleccioná un archivo WAV.' })
        const declaredType = String(request.headers['content-type'] || '').toLowerCase()
        if (!['application/octet-stream', 'audio/wav', 'audio/wave', 'audio/x-wav', 'audio/vnd.wave'].includes(declaredType)) return sendJson(response, 415, { error: 'El archivo debe ser WAV.' })
        const chunks = []; let size = 0; let tooLarge = false
        request.on('data', (chunk) => { size += chunk.length; if (size > 50 * 1024 * 1024) { tooLarge = true; chunks.length = 0 } else if (!tooLarge) chunks.push(chunk) })
        request.on('end', bindDataContext(async () => {
          if (tooLarge) return sendJson(response, 413, { error: 'El audio no puede superar los 50 MB.' })
          if (size < 12) return sendJson(response, 400, { error: 'El archivo WAV está vacío o incompleto.' })
          const bytes = Buffer.concat(chunks)
          if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') return sendJson(response, 415, { error: 'El contenido del archivo no parece ser un WAV válido.' })
          const id = randomBytes(16).toString('hex')
          const fileName = `${id}.wav`
          if (!await persistUpload(response, 'wallet-call-audios', fileName, bytes)) return
          const record = { id, name, idNumber, phone, email, fileName, originalName, size, uploadedBy: actor.username, uploadedAt: new Date().toISOString() }
          const records = await readRecords(); records.push(record)
          try { await writeData(walletCallAudiosFile, records) }
          catch {
            await deleteAsset('wallet-call-audios', fileName).catch((error) => console.error('No se pudo retirar un audio sin registro:', error.name))
            return sendJson(response, 503, { error: 'No se pudieron guardar los datos de la llamada. Volvé a intentar la carga.' })
          }
          return sendJson(response, 201, record)
        }))
      })

      use('/api/pay/caso-imagen', async (request, response, next) => {
        if (!['GET', 'POST'].includes(request.method)) return next()
        const mimeByExtension = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }
        if (request.method === 'GET') {
          if (!(await currentSessionUser(request))) return sendJson(response, 401, { error: 'Iniciá sesión para acceder a la imagen.' })
          const fileName = new URL(request.url, 'http://localhost').searchParams.get('file') || ''
          if (!/^[a-f0-9]{24}\.(png|jpg|webp|gif|mp4|webm|mov)$/.test(fileName)) return sendJson(response, 404, { error: 'Adjunto no encontrado.' })
          const contentType = mimeByExtension[fileName.split('.').pop()]
          if (!await serveAsset(response, 'pay-casos-imagenes', fileName, { contentType, rangeHeader: request.headers.range || '' })) {
            return sendJson(response, 404, { error: 'Imagen no encontrada.' })
          }
          return
        }
        if (!(await canUsePay(request))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        const mimeTypes = {
          'image/png': { extension: 'png', valid: (buffer) => buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
          'image/jpeg': { extension: 'jpg', valid: (buffer) => buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff },
          'image/webp': { extension: 'webp', valid: (buffer) => buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' },
          'image/gif': { extension: 'gif', valid: (buffer) => ['GIF87a', 'GIF89a'].includes(buffer.toString('ascii', 0, 6)) },
          'video/mp4': { extension: 'mp4', valid: (buffer) => buffer.toString('ascii', 4, 8) === 'ftyp' },
          'video/webm': { extension: 'webm', valid: (buffer) => buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) },
          'video/quicktime': { extension: 'mov', valid: (buffer) => buffer.toString('ascii', 4, 8) === 'ftyp' },
        }
        const imageType = mimeTypes[String(request.headers['content-type'] || '').split(';')[0].toLowerCase()]
        if (!imageType) return sendJson(response, 415, { error: 'Solo se permiten imágenes PNG, JPG, WEBP o GIF, y videos MP4, WEBM o MOV.' })
        const chunks = []
        let size = 0
        let tooLarge = false
        request.on('data', (chunk) => {
          size += chunk.length
          if (size > (imageType.extension === 'mp4' || imageType.extension === 'webm' || imageType.extension === 'mov' ? 50 : 12) * 1024 * 1024) { tooLarge = true; chunks.length = 0 }
          else if (!tooLarge) chunks.push(chunk)
        })
        request.on('end', async () => {
          if (tooLarge) return sendJson(response, 413, { error: 'Las imágenes pueden pesar hasta 12 MB y los videos hasta 50 MB.' })
          const image = Buffer.concat(chunks)
          if (!image.length || !imageType.valid(image)) return sendJson(response, 400, { error: 'El contenido del archivo no coincide con el formato indicado.' })
          const fileName = `${createHash('sha256').update(image).digest('hex').slice(0, 24)}.${imageType.extension}`
          if (!await persistUpload(response, 'pay-casos-imagenes', fileName, image)) return
          return sendJson(response, 201, { url: `/api/pay/caso-imagen?file=${fileName}`, name: fileName, size, type: mimeByExtension[imageType.extension] })
        })
      })

      use('/api/pay/guia-url', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = await currentSessionUser(request)
        if (actor?.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede importar guías.' })
        try {
          const { url, password } = await readRequestBody(request)
          if (!await verifyPassword(String(password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
          if (typeof url !== 'string' || !url.trim() || url.length > 4000) return sendJson(response, 400, { error: 'Ingresá una URL válida de hasta 4000 caracteres.' })
          const guide = await importarGuiaDesdeUrl(url.trim())
          return sendJson(response, 200, guide)
        } catch (error) {
          return sendJson(response, 400, { error: error.message || 'No se pudo extraer el documento desde esa URL.' })
        }
      })

      use('/api/pay/guia-archivo', async (request, response, next) => {
        const actor = await currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('pay'))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (request.method === 'GET') {
          const fileName = String(request.url || '').split('?')[0].replace(/^\//, '')
          if (!/^[a-f0-9]{48}\.(pdf|docx?|txt|md|html?)$/.test(fileName)) return sendJson(response, 404, { error: 'Documento no encontrado.' })
          const extension = path.extname(fileName).toLowerCase()
          const mimeTypes = { '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.htm': 'text/plain; charset=utf-8', '.html': 'text/plain; charset=utf-8' }
          const requestedName = new URL(request.url, 'http://localhost').searchParams.get('name') || fileName
          const mode = ['.pdf', '.txt', '.md'].includes(extension) ? 'inline' : 'attachment'
          if (!await serveAsset(response, 'pay-guide-documents', fileName, {
            contentType: mimeTypes[extension] || 'application/octet-stream',
            disposition: downloadDisposition(mode, requestedName),
          })) return sendJson(response, 404, { error: 'Documento no encontrado.' })
          return
        }
        if (request.method !== 'POST') return next()
        if (actor.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede importar documentos.' })
        let confirmationPassword = ''
        try { confirmationPassword = decodeURIComponent(String(request.headers['x-admin-password'] || '')) } catch { return sendJson(response, 400, { error: 'La contraseña de confirmación no es válida.' }) }
        if (!await verifyPassword(confirmationPassword, actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
        const originalName = path.basename(decodeURIComponent(String(request.headers['x-file-name'] || 'documento').slice(0, 180)))
        const extension = path.extname(originalName).toLowerCase()
        if (!['.pdf', '.doc', '.docx', '.txt', '.md', '.html', '.htm'].includes(extension)) return sendJson(response, 415, { error: 'Formato no permitido. Usá PDF, DOC, DOCX, TXT, MD o HTML.' })
        const chunks = []
        let size = 0
        let tooLarge = false
        request.on('data', (chunk) => { size += chunk.length; if (size > 20 * 1024 * 1024) { tooLarge = true; chunks.length = 0 } else if (!tooLarge) chunks.push(chunk) })
        request.on('end', async () => {
          if (tooLarge) return sendJson(response, 413, { error: 'El documento no puede superar los 20 MB.' })
          if (!size) return sendJson(response, 400, { error: 'El documento está vacío.' })
          const file = Buffer.concat(chunks)
          const fileName = `${createHash('sha256').update(file).digest('hex').slice(0, 48)}${extension}`
          if (!await persistUpload(response, 'pay-guide-documents', fileName, file)) return
          return sendJson(response, 200, { url: `/api/pay/guia-archivo/${fileName}?name=${encodeURIComponent(originalName)}`, name: originalName, size })
        })
      })

      use('/api/pay/guia-html', async (request, response, next) => {
        if (request.method !== 'GET') return next()
        if (!(await canUsePay(request))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        const filename = String(request.url || '').split('?')[0].replace(/^\//, '')
        const guides = await readData(payGuidesFile)
        if (validPayGuideHtml(filename) && guides.some((guide) => guide.htmlObject === filename)) {
          if (await serveAsset(response, 'pay-guide-documents', `generated/${filename}`, {
            contentType: 'text/plain; charset=utf-8', disposition: downloadDisposition('attachment', 'guia.html'),
          })) return
        }
        return sendJson(response, 404, { error: 'Documento no encontrado.' })
      })

      use('/api/pay/guias', async (request, response, next) => {
        if (!['GET', 'PUT', 'DELETE'].includes(request.method)) return next()
        const actor = await currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('pay'))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (request.method === 'GET') return sendJson(response, 200, await hydratePayGuideHtml(await readData(payGuidesFile)))
        if (actor.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede modificar las guías.' })
        try {
          if (request.method === 'DELETE') {
            const input = await readRequestBody(request)
            if (!input || typeof input.id !== 'string' || !input.id.trim() || input.id.length > 200) return sendJson(response, 400, { error: 'Indicá una guía válida para eliminar.' })
            if (!await verifyPassword(String(input.password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
            const guides = await readData(payGuidesFile)
            const remaining = guides.filter((guide) => String(guide.id) !== input.id)
            if (remaining.length === guides.length) return sendJson(response, 404, { error: 'No se encontró la guía.' })
            await writeData(payGuidesFile, remaining)
            await recordGuideChanges(guides, remaining, actor)
            return sendJson(response, 200, { ok: true })
          }
          const input = await readRequestBody(request)
          if (!await verifyPassword(String(input.password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
          const guides = input.guides
          if (!Array.isArray(guides) || guides.length > 500 || guides.some((guide) => !guide || typeof guide.id !== 'string' || typeof guide.title !== 'string' || !guide.title.trim() || guide.title.length > 200 || typeof guide.kind !== 'string' || typeof guide.description !== 'string' || guide.description.length > 5000 || !Array.isArray(guide.steps) || guide.steps.length > 100 || guide.steps.some((step) => typeof step !== 'string' || step.length > 2000) || typeof (guide.content || '') !== 'string' || (guide.content || '').length > 100000 || (guide.htmlDocument && (typeof guide.htmlDocument !== 'string' || Buffer.byteLength(guide.htmlDocument, 'utf8') > 50 * 1024 * 1024)) || (guide.sourceUrl && (typeof guide.sourceUrl !== 'string' || guide.sourceUrl.length > 4000 || !/^https:\/\//i.test(guide.sourceUrl))) || (guide.attachment && typeof guide.attachment.url !== 'string'))) return sendJson(response, 400, { error: 'Revisá los campos de las guías antes de guardar.' })
          const previousGuides = await readData(payGuidesFile)
          const stored = await storePayGuideHtml(guides, previousGuides)
          await writeData(payGuidesFile, stored)
          await recordGuideChanges(previousGuides, stored, actor)
          return sendJson(response, 200, { ok: true })
        } catch { return sendJson(response, 400, { error: 'No se pudieron guardar las guías.' }) }
      })

      use('/api/portales', async (request, response, next) => {
        if (!['GET', 'PUT'].includes(request.method)) return next()
        const user = await currentSessionUser(request)
        const allowedProjects = new Set(['wallet', 'pay', ...(await readCustomModuleIds())])
        if (!user || (user.role !== 'administrador' && !user.projects?.some((project) => allowedProjects.has(project)))) return sendJson(response, 403, { error: 'No tenés acceso a los portales.' })
        if (request.method === 'GET') {
          const portals = await readData(portalsFile)
          return sendJson(response, 200, user.role === 'administrador' ? portals : portals.filter((portal) => user.projects?.includes(portal.project)))
        }
        if (user.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede modificar los portales.' })
        try {
          const portals = await readRequestBody(request)
          if (!Array.isArray(portals) || portals.some((portal) => !portal || typeof portal.id !== 'string' || typeof portal.name !== 'string' || typeof portal.url !== 'string' || !allowedProjects.has(portal.project) || !/^https?:\/\//i.test(portal.url))) return sendJson(response, 400, { error: 'Revisá los datos y la dirección de cada portal.' })
          await readData(portalsFile)
          await writeData(portalsFile, portals)
          return sendJson(response, 200, { ok: true })
        } catch { return sendJson(response, 400, { error: 'No se pudieron guardar los portales.' }) }
      })

      use('/api/modulo', async (request, response, next) => {
        if (!['GET', 'PUT'].includes(request.method)) return next()
        const user = await currentSessionUser(request)
        if (!user) return sendJson(response, 403, { error: 'Iniciá sesión para acceder al portal.' })
        const moduleId = new URL(request.url, 'http://localhost').searchParams.get('id') || ''
        if (!/^[a-zA-Z0-9-]{1,80}$/.test(moduleId)) return sendJson(response, 400, { error: 'El portal solicitado no es válido.' })
        try {
          const modules = await readData(modulesFile)
          const index = modules.findIndex((module) => module.id === moduleId)
          if (index < 0) return sendJson(response, 404, { error: 'No se encontró el portal.' })
          if (user.role !== 'administrador' && !user.projects?.includes(moduleId)) return sendJson(response, 403, { error: 'No tenés acceso a este portal.' })
          if (request.method === 'GET') return sendJson(response, 200, modules[index])
          if (user.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede configurar el portal.' })
          const updated = await readRequestBody(request)
          const validDocument = (document) => document && typeof document.id === 'string' && typeof document.title === 'string' && document.title.trim() && document.title.length <= 200 && typeof document.url === 'string' && document.url.length <= 4000 && (!document.url || /^https?:\/\//i.test(document.url)) && (document.content == null || (typeof document.content === 'string' && document.content.length <= 200000)) && (document.originalHtmlUrl == null || (typeof document.originalHtmlUrl === 'string' && document.originalHtmlUrl.length <= 4000 && (document.originalHtmlUrl.startsWith('/document-assets/') || /^https?:\/\//i.test(document.originalHtmlUrl))))
          const validContent = !updated.content || (typeof updated.content.title === 'string' && updated.content.title.length <= 120 && typeof updated.content.description === 'string' && updated.content.description.length <= 500 && Array.isArray(updated.content.categories) && updated.content.categories.length <= 100 && updated.content.categories.every((category) => category && typeof category.id === 'string' && typeof category.title === 'string' && category.title.trim() && category.title.length <= 160 && typeof category.description === 'string' && category.description.length <= 500 && Array.isArray(category.documents) && category.documents.length <= 200 && category.documents.every(validDocument)))
          const validCommunications = !updated.communications || (Array.isArray(updated.communications) && updated.communications.length <= 500 && updated.communications.every((item) => item && typeof item.id === 'string' && typeof item.message === 'string' && item.message.trim() && item.message.length <= 20000 && typeof item.createdAt === 'string'))
          const validLinks = !updated.links || (Array.isArray(updated.links) && updated.links.length <= 200 && updated.links.every((link) => link && typeof link.id === 'string' && typeof link.name === 'string' && link.name.trim() && link.name.length <= 160 && typeof link.description === 'string' && link.description.length <= 500 && typeof link.url === 'string' && /^https?:\/\//i.test(link.url) && link.url.length <= 4000))
          const validBrand = !updated.brand || (typeof updated.brand.backgroundColor === 'string' && /^#[0-9a-f]{6}$/i.test(updated.brand.backgroundColor) && typeof updated.brand.backgroundImage === 'string' && updated.brand.backgroundImage.length <= 4000 && (!updated.brand.backgroundImage || /^https:\/\//i.test(updated.brand.backgroundImage)) && (updated.brand.logoUrl == null || (typeof updated.brand.logoUrl === 'string' && updated.brand.logoUrl.length <= 3 * 1024 * 1024 && (!updated.brand.logoUrl || /^https:\/\//i.test(updated.brand.logoUrl) || /^data:image\/(?:png|jpeg);base64,/i.test(updated.brand.logoUrl)))))
          if (!updated || updated.id !== moduleId || typeof updated.name !== 'string' || !updated.name.trim() || updated.name.length > 80 || typeof updated.description !== 'string' || updated.description.length > 240 || !validContent || !validCommunications || !validLinks || !validBrand) return sendJson(response, 400, { error: 'Revisá el contenido, los comunicados, la identidad visual y los enlaces del portal.' })
          modules[index] = updated
          await writeData(modulesFile, modules)
          return sendJson(response, 200, updated)
        } catch { return sendJson(response, 400, { error: 'No se pudo guardar la configuración del portal.' }) }
      })

      use('/api/modulos', async (request, response, next) => {
        if (!['GET', 'PUT'].includes(request.method)) return next()
        const user = await currentSessionUser(request)
        if (!user) return sendJson(response, 403, { error: 'Iniciá sesión para ver los portales.' })
        if (request.method === 'GET') {
          try {
            const modules = await readData(modulesFile)
            return sendJson(response, 200, user.role === 'administrador' ? modules : modules.filter((module) => user.projects?.includes(module.id)))
          }
          catch { return sendJson(response, 200, []) }
        }
        if (user.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede gestionar los portales.' })
        try {
          const modules = await readRequestBody(request)
          const valid = Array.isArray(modules) && modules.length <= 100 && modules.every((module) => module && typeof module.id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(module.id) && typeof module.name === 'string' && module.name.trim() && module.name.length <= 80 && typeof module.description === 'string' && module.description.length <= 240)
          if (!valid || new Set(modules.map((module) => module.id)).size !== modules.length) return sendJson(response, 400, { error: 'Revisá el nombre y la descripción del portal.' })
          await readData(modulesFile)
          await writeData(modulesFile, modules)
          return sendJson(response, 200, { ok: true, modules })
        } catch { return sendJson(response, 400, { error: 'No se pudieron guardar los portales.' }) }
      })

      use('/api/pay/casinos', async (request, response, next) => {
        if (!['GET', 'PUT'].includes(request.method)) return next()
        if (!(await canUsePay(request))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (request.method === 'GET') return sendJson(response, 200, await readData(payCasinosFile))
        if ((await currentSessionUser(request))?.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede modificar casinos y métodos de pago.' })
        try {
          const casinos = await readRequestBody(request)
          if (!Array.isArray(casinos) || casinos.length > 500 || casinos.some((casino) => !casino || (typeof casino.id !== 'string' && typeof casino.id !== 'number') || typeof casino.name !== 'string' || !casino.name.trim() || casino.name.length > 200 || !['Activo', 'En revisión', 'Inactivo'].includes(casino.status) || (casino.currency != null && !PAY_CURRENCY_CODES.includes(casino.currency)) || !Array.isArray(casino.paymentMethods || []) || (casino.paymentMethods || []).length > 50 || (casino.paymentMethods || []).some((method) => typeof method !== 'string' || !method.trim() || method.length > 100))) return sendJson(response, 400, { error: 'Revisá los datos de casinos y métodos de pago.' })
          await readData(payCasinosFile)
          await writeData(payCasinosFile, casinos)
          return sendJson(response, 200, { ok: true })
        } catch {
          return sendJson(response, 400, { error: 'No se pudieron guardar los casinos.' })
        }
      })

      use('/api/pay/reportes', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = await currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('pay'))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        try {
          const input = await readRequestBody(request)
          const textFields = ['account', 'analysis', 'manualReply']
          if (!input || typeof input !== 'object' || typeof input.casinoId !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.date || '') || textFields.some((field) => typeof (input[field] || '') !== 'string' || (input[field] || '').length > 20000) || !input.counts || Object.values(input.counts).some((value) => typeof value !== 'string' || (value && (!/^\d+$/.test(value) || Number(value) > 100000000)))) return sendJson(response, 400, { error: 'Revisá la fecha, los totales y el análisis antes de guardar.' })
          if (input.attachment && (typeof input.attachment.url !== 'string' || !input.attachment.url.startsWith(`/api/pay/documento/${input.casinoId}/`) || typeof input.attachment.name !== 'string')) return sendJson(response, 400, { error: 'El documento adjunto no es válido.' })
          const casinos = await readData(payCasinosFile)
          const casino = casinos.find((item) => String(item.id) === input.casinoId && item.status === 'Activo')
          if (!casino) return sendJson(response, 404, { error: 'No se encontró un casino activo para guardar el reporte.' })
          const report = { id: randomBytes(16).toString('hex'), title: String(input.title || 'Reporte').slice(0, 200), date: input.date, account: String(input.account || ''), counts: input.counts, analysis: String(input.analysis || ''), manualReply: String(input.manualReply || ''), attachment: input.attachment || null, createdAt: new Date().toISOString(), author: String(actor.displayName || actor.name || actor.username || 'Equipo').slice(0, 120) }
          casino.reports = Array.isArray(casino.reports) ? casino.reports : []
          casino.reports.push(report)
          await writeData(payCasinosFile, casinos)
          return sendJson(response, 201, { report, casino })
        } catch { return sendJson(response, 400, { error: 'No se pudo guardar el reporte.' }) }
      })

      use('/api/pay/casos-eliminados', async (request, response, next) => {
        const actor = await currentSessionUser(request)
        if (!actor || actor.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede consultar los registros eliminados.' })
        if (request.method !== 'GET') return sendJson(response, 405, { error: 'El archivo de registros eliminados es de solo lectura.' })
        return sendJson(response, 200, await readData(deletedPayCasesFile))
      })

      use('/api/pay/casos-solicitudes', async (request, response, next) => {
        const actor = await currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('pay'))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (request.method === 'GET') {
          const requests = await readData(payCaseChangeRequestsFile)
          const visibleRequests = actor.role === 'administrador' ? requests : requests.filter((item) => item.requestedByUsername === actor.username && item.status === 'Pendiente')
          return sendJson(response, 200, visibleRequests.sort((a, b) => new Date(b.requestedAt) - new Date(a.requestedAt)))
        }
        if (request.method !== 'POST') return sendJson(response, 405, { error: 'Método no permitido.' })
        try {
          const input = await readRequestBody(request)
          if (actor.role === 'administrador' && input.requestMode !== 'agent') return sendJson(response, 403, { error: 'Para solicitar una modificación, cambiá al modo agente.' })
          const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
          if (!input.caseId || !reason || reason.length > 1000 || !input.changes || typeof input.changes !== 'object') return sendJson(response, 400, { error: 'Indicá el motivo y los cambios solicitados.' })
          const cases = await readData(payCasesFile)
          const record = cases.find((item) => String(item.id) === String(input.caseId))
          if (!record || record.createdByUsername !== actor.username) return sendJson(response, 403, { error: 'Solo podés solicitar cambios para un caso que registraste.' })
          const pending = await readData(payCaseChangeRequestsFile)
          if (pending.some((item) => item.caseId === record.id && item.status === 'Pendiente')) return sendJson(response, 409, { error: 'Este caso ya tiene una solicitud pendiente de revisión.' })
          const casinos = await readData(payCasinosFile)
          const change = input.changes
          const casino = casinos.find((item) => String(item.id) === String(change.casinoId) && item.status === 'Activo')
          const paymentMethod = casino?.paymentMethods?.find((item) => item === change.paymentMethod)
          const amount = Number(change.amount)
          const currency = monedaSegunCasino(casino) || change.currency
          const validAmount = PAY_CURRENCY_CODES.includes(currency) && Number.isFinite(amount) && amount > 0 && amount <= 100000000000000 && (montoUsaDecimales(currency) ? Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-7 : Number.isInteger(amount))
          const registrationType = change.registrationType || 'Normal'
          const manualReason = typeof change.manualReason === 'string' ? change.manualReason.trim() : ''
          const externalOrderId = typeof change.externalOrderId === 'string' ? change.externalOrderId.trim() : ''
          const replacementAttachment = change.replacementAttachment
          if (replacementAttachment !== undefined && (!replacementAttachment || typeof replacementAttachment.name !== 'string' || replacementAttachment.name.length > 200 || typeof replacementAttachment.url !== 'string' || !/^\/api\/pay\/caso-imagen\?file=[a-f0-9]{24}\.(png|jpg|webp|gif)$/.test(replacementAttachment.url) || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(replacementAttachment.type) || !Number.isFinite(replacementAttachment.size) || replacementAttachment.size <= 0 || replacementAttachment.size > 12 * 1024 * 1024)) return sendJson(response, 400, { error: 'La imagen de reemplazo no es válida.' })
          if (!casino || !paymentMethod || !validAmount || !['Normal', 'Manual'].includes(registrationType) || !['Depósito', 'Retiro'].includes(change.operation) || typeof change.playerId !== 'string' || !change.playerId.trim() || change.playerId.length > 120 || typeof change.transactionId !== 'string' || !change.transactionId.trim() || change.transactionId.length > 160 || externalOrderId.length > 160 || (registrationType === 'Normal' && !externalOrderId) || (registrationType === 'Manual' && (!manualReason || manualReason.length > 1000))) return sendJson(response, 400, { error: 'Revisá los datos del caso antes de enviar la solicitud.' })
          const normalizedChanges = { casinoId: String(casino.id), casino: casino.name, paymentMethod, registrationType, manualReason: registrationType === 'Manual' ? manualReason : '', playerId: change.playerId.trim(), transactionId: change.transactionId.trim(), externalOrderId, amount, currency, operation: change.operation }
          if (replacementAttachment) normalizedChanges.attachments = [{ url: replacementAttachment.url, name: replacementAttachment.name, size: replacementAttachment.size, type: replacementAttachment.type }]
          const changeRequest = { id: randomBytes(16).toString('hex'), caseId: record.id, requestedBy: String(actor.displayName || actor.name || actor.username), requestedByUsername: actor.username, requestedAt: new Date().toISOString(), reason, changes: normalizedChanges, originalRecord: { ...record }, previousValues: Object.fromEntries(Object.keys(normalizedChanges).map((key) => [key, record[key]])), status: 'Pendiente' }
          pending.push(changeRequest)
          await writeData(payCaseChangeRequestsFile, pending)
          return sendJson(response, 201, changeRequest)
        } catch { return sendJson(response, 400, { error: 'No se pudo guardar la solicitud de cambio.' }) }
      })

      use('/api/admin/pay/casos-solicitudes-resolver', async (request, response, next) => {
        const actor = await currentSessionUser(request)
        if (!actor || actor.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede revisar solicitudes.' })
        if (request.method !== 'POST') return sendJson(response, 405, { error: 'Método no permitido.' })
        try {
          const input = await readRequestBody(request)
          if (!['Aprobada', 'Rechazada'].includes(input.decision)) return sendJson(response, 400, { error: 'Elegí una decisión válida.' })
          if (input.decision === 'Aprobada' && !await verifyPassword(String(input.password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
          const requests = await readData(payCaseChangeRequestsFile)
          const changeRequest = requests.find((item) => item.id === input.requestId && item.status === 'Pendiente')
          if (!changeRequest) return sendJson(response, 404, { error: 'La solicitud ya no está pendiente o no existe.' })
          let cases
          if (input.decision === 'Aprobada') {
            cases = await readData(payCasesFile)
            const record = cases.find((item) => item.id === changeRequest.caseId)
            if (!record) return sendJson(response, 404, { error: 'El caso ya no está activo y no se puede modificar.' })
            Object.assign(record, changeRequest.changes, { modifiedAt: new Date().toISOString(), modifiedBy: String(actor.displayName || actor.name || actor.username) })
          }
          changeRequest.status = input.decision
          changeRequest.reviewedAt = new Date().toISOString()
          changeRequest.reviewedBy = String(actor.displayName || actor.name || actor.username)
          const changes = [[payCaseChangeRequestsFile, requests]]
          if (cases) changes.push([payCasesFile, cases])
          await writeDataBatch(changes)
          return sendJson(response, 200, { ok: true, request: changeRequest })
        } catch { return sendJson(response, 400, { error: 'No se pudo resolver la solicitud.' }) }
      })

      use('/api/pay/incidentes', async (request, response, next) => {
        if (!['GET', 'POST', 'PUT'].includes(request.method)) return next()
        const actor = await currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('pay'))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (request.method === 'GET') {
          const incidents = await readData(payIncidentsFile)
          return sendJson(response, 200, incidents.sort((a, b) => `${b.incidentDate}T${b.incidentTime}`.localeCompare(`${a.incidentDate}T${a.incidentTime}`)))
        }
        try {
          const input = await readRequestBody(request)
          const incidents = await readData(payIncidentsFile)
          if (request.method === 'PUT') {
            if (actor.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede actualizar el seguimiento.' })
            const id = String(input?.id || '')
            const status = String(input?.status || '')
            const resolution = typeof input?.resolution === 'string' ? input.resolution.trim() : ''
            if (!id || !PAY_INCIDENT_STATUSES.includes(status) || resolution.length > 3000 || (status === 'Resuelto' && !resolution)) return sendJson(response, 400, { error: 'Revisá el estado y escribí una respuesta de administración obligatoria para resolver el incidente.' })
            const incident = incidents.find((item) => item.id === id)
            if (!incident) return sendJson(response, 404, { error: 'No se encontró el incidente.' })
            const updatedAt = new Date().toISOString()
            const updatedBy = String(actor.displayName || actor.name || actor.username || 'Administración').trim().slice(0, 120)
            const statusHistory = Array.isArray(incident.statusHistory) ? [...incident.statusHistory] : []
            if (!statusHistory.length && (incident.updatedAt || incident.updatedBy || incident.resolution)) {
              statusHistory.push({ status: incident.status, updatedAt: incident.updatedAt || incident.reportedAt, updatedBy: incident.updatedBy || 'Administración', comment: incident.resolution || '' })
            }
            statusHistory.push({ status, updatedAt, updatedBy, comment: resolution })
            incident.status = status
            incident.resolution = resolution
            incident.updatedAt = updatedAt
            incident.updatedBy = updatedBy
            incident.statusHistory = statusHistory
            await writeData(payIncidentsFile, incidents)
            return sendJson(response, 200, incident)
          }

          const incidentDate = String(input?.incidentDate || '')
          const incidentTime = String(input?.incidentTime || '')
          const casinoId = String(input?.casinoId || '')
          const paymentMethod = String(input?.paymentMethod || '')
          const operation = String(input?.operation || '')
          const type = String(input?.type || '')
          const severity = String(input?.severity || '')
          const assignedAdmin = typeof input?.assignedAdmin === 'string' ? input.assignedAdmin.trim() : ''
          const description = typeof input?.description === 'string' ? input.description.trim() : ''
          const playerIds = typeof input?.playerIds === 'string' ? input.playerIds.trim() : ''
          const attachments = Array.isArray(input?.attachments) ? input.attachments : []
          const transactionId = typeof input?.transactionId === 'string' ? input.transactionId.trim() : ''
          const hasAmount = input?.amount !== null && input?.amount !== undefined && input?.amount !== ''
          const amount = hasAmount ? Number(input.amount) : null
          const parsedIncidentDate = new Date(`${incidentDate}T${incidentTime}:00Z`)
          const validIncidentDateTime = /^\d{4}-\d{2}-\d{2}$/.test(incidentDate)
            && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(incidentTime)
            && Number.isFinite(parsedIncidentDate.getTime())
            && parsedIncidentDate.toISOString().slice(0, 16) === `${incidentDate}T${incidentTime}`
          if (!validIncidentDateTime) return sendJson(response, 400, { error: 'Ingresá una fecha y hora válidas para el incidente.' })
          if (!PAY_INCIDENT_OPERATIONS.includes(operation) || !PAY_INCIDENT_TYPES.includes(type) || !PAY_INCIDENT_SEVERITIES.includes(severity)) return sendJson(response, 400, { error: 'Elegí una operación, un tipo y una severidad válidos.' })
          if (!description || description.length > 5000 || !assignedAdmin || assignedAdmin.length > 120 || playerIds.length > 1000 || transactionId.length > 160) return sendJson(response, 400, { error: 'Completá el resumen, el administrador y verificá los límites de texto de los demás campos.' })
          if (attachments.length > 4 || attachments.some((item) => !item || typeof item.name !== 'string' || item.name.length > 120 || !['image/png', 'image/jpeg', 'image/webp'].includes(item.type) || typeof item.url !== 'string' || !/^\/api\/pay\/caso-imagen\?file=[a-f0-9]{24}\.(png|jpg|webp)$/.test(item.url))) return sendJson(response, 400, { error: 'Adjuntá hasta 4 capturas PNG, JPG o WebP de hasta 2 MB cada una.' })
          if (hasAmount && (!Number.isFinite(amount) || amount <= 0 || amount > 100000000000000)) return sendJson(response, 400, { error: 'El monto afectado debe ser mayor que cero.' })
          const casinos = await readData(payCasinosFile)
          const casino = casinos.find((item) => String(item.id) === casinoId && item.status === 'Activo')
          if (!casino) return sendJson(response, 400, { error: 'Elegí un casino activo configurado en Orbital Pay.' })
          if (!(casino.paymentMethods || []).includes(paymentMethod)) return sendJson(response, 400, { error: 'Elegí un método habilitado para el casino seleccionado.' })
          const currency = monedaSegunCasino(casino)
          if (hasAmount && !currency) return sendJson(response, 400, { error: 'No se pudo determinar la moneda del casino.' })
          if (hasAmount && !montoUsaDecimales(currency) && !Number.isInteger(amount)) return sendJson(response, 400, { error: `El monto en ${currency} debe ser entero.` })
          if (hasAmount && montoUsaDecimales(currency) && Math.abs(amount * 100 - Math.round(amount * 100)) >= 1e-7) return sendJson(response, 400, { error: `El monto en ${currency} admite hasta dos decimales.` })
          const reportedAt = new Date().toISOString()
          const reportedBy = String(actor.displayName || actor.name || actor.username || 'Equipo').trim().slice(0, 120)
          const incident = {
            id: randomBytes(16).toString('hex'), incidentDate, incidentTime, reportedAt,
            casinoId: String(casino.id), casino: casino.name, paymentMethod, operation, type, severity, assignedAdmin,
            status: 'Abierto', playerIds, transactionId, amount, currency, attachments,
            description, resolution: '', reportedBy, reportedByUsername: actor.username,
          }
          incidents.push(incident)
          await writeData(payIncidentsFile, incidents)
          return sendJson(response, 201, incident)
        } catch { return sendJson(response, 400, { error: 'No se pudo guardar el incidente.' }) }
      })

      use('/api/pay/casos', async (request, response, next) => {
        if (!['GET', 'POST', 'DELETE'].includes(request.method)) return next()
        const actor = await currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('pay'))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (request.method === 'GET') {
          const cases = await readData(payCasesFile)
          let changed = false
          const agents = (await readUsers()).filter((item) => item.role === 'agente')
          for (const record of cases) {
            if (record.createdByUsername) continue
            const matches = agents.filter((user) => [user.displayName, user.name, user.username].filter(Boolean).some((name) => name === (record.agentName || record.author)))
            if (matches.length === 1) { record.createdByUsername = matches[0].username; changed = true }
          }
          if (changed) await writeData(payCasesFile, cases)
          return sendJson(response, 200, cases)
        }
        if (request.method === 'DELETE') {
          if (actor.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede eliminar registros.' })
          let input
          try { input = await readRequestBody(request) } catch { return sendJson(response, 400, { error: 'No se recibieron los datos de confirmación.' }) }
          const caseId = input.caseId
          const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
          if (!reason || reason.length > 1000) return sendJson(response, 400, { error: 'El motivo de eliminación es obligatorio (máximo 1000 caracteres).' })
          if (!await verifyPassword(String(input.password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
          if (!caseId) return sendJson(response, 400, { error: 'Falta el identificador del registro.' })
          const cases = await readData(payCasesFile)
          const recordIndex = cases.findIndex((item) => String(item.id) === caseId)
          if (recordIndex < 0) return sendJson(response, 404, { error: 'No se encontró el registro.' })
          const [record] = cases.splice(recordIndex, 1)
          const deletedCases = await readData(deletedPayCasesFile)
          const changeRequests = await readData(payCaseChangeRequestsFile)
          changeRequests.forEach((item) => { if (item.caseId === record.id && item.status === 'Pendiente') { item.status = 'Cancelada'; item.reviewedAt = new Date().toISOString(); item.reviewedBy = 'Sistema'; item.reviewNote = 'El caso fue eliminado mientras la solicitud estaba pendiente.' } })
          deletedCases.push({ ...record, deletedAt: new Date().toISOString(), deletedBy: String(actor.displayName || actor.name || actor.username || 'Administrador').trim(), deletedByUsername: actor.username, deletionReason: reason })
          await writeDataBatch([
            [deletedPayCasesFile, deletedCases],
            [payCasesFile, cases],
            [payCaseChangeRequestsFile, changeRequests],
          ])
          return sendJson(response, 200, { ok: true, record })
        }
        try {
          const input = await readRequestBody(request)
          const validAmount = Boolean(input && typeof input === 'object' && typeof input.amount === 'number' && Number.isFinite(input.amount) && input.amount > 0 && input.amount <= 100000000000000)
          const registrationType = input?.registrationType || 'Normal'
          const externalOrderId = typeof input?.externalOrderId === 'string' ? input.externalOrderId.trim() : ''
          const manualReason = typeof input?.manualReason === 'string' ? input.manualReason.trim() : ''
          const attachments = input?.attachments === undefined ? [] : input.attachments
          if (!input || typeof input !== 'object') return sendJson(response, 400, { error: 'No se recibieron datos válidos para el caso.' })
          if (!Array.isArray(attachments) || attachments.length > 5 || attachments.some((file) => !file || typeof file.name !== 'string' || file.name.length > 200 || typeof file.url !== 'string' || !/^\/api\/pay\/caso-imagen\?file=[a-f0-9]{24}\.(png|jpg|webp|gif|mp4|webm|mov)$/.test(file.url) || !['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime'].includes(file.type))) return sendJson(response, 400, { error: 'Los adjuntos no son válidos. Podés incluir hasta 5 imágenes o videos cargados.' })
          if (!['Normal', 'Manual'].includes(registrationType)) return sendJson(response, 400, { error: 'Elegí Registro normal o Registro manual.' })
          if (!['Depósito', 'Retiro'].includes(input.operation)) return sendJson(response, 400, { error: 'Elegí Depósito o Retiro como operación.' })
          if (!validAmount) {
            return sendJson(response, 400, { error: 'Ingresá un monto válido mayor que cero.' })
          }
          if (typeof input.playerId !== 'string' || !input.playerId.trim() || input.playerId.length > 120) return sendJson(response, 400, { error: 'Completá el ID de jugador (máximo 120 caracteres).' })
          if (typeof input.transactionId !== 'string' || !input.transactionId.trim() || input.transactionId.length > 160) return sendJson(response, 400, { error: 'Completá el ID de transacción (máximo 160 caracteres).' })
          if ((input.externalOrderId !== undefined && typeof input.externalOrderId !== 'string') || externalOrderId.length > 160 || (registrationType === 'Normal' && !externalOrderId)) return sendJson(response, 400, { error: registrationType === 'Normal' ? 'El ID de orden externa es obligatorio para un registro normal.' : 'El ID de orden externa no puede superar 160 caracteres.' })
          if (registrationType === 'Manual' && (!manualReason || manualReason.length > 1000)) return sendJson(response, 400, { error: 'El motivo del registro manual es obligatorio y admite hasta 1000 caracteres.' })
          const casinos = await readData(payCasinosFile)
          const casino = casinos.find((item) => String(item.id) === String(input.casinoId) && item.status === 'Activo')
          if (!casino) return sendJson(response, 400, { error: 'Elegí un casino activo configurado por administración.' })
          const paymentMethod = (casino.paymentMethods || []).find((method) => method === input.paymentMethod)
          if (!paymentMethod) return sendJson(response, 400, { error: 'Elegí un método de pago habilitado para el casino.' })
          const currency = monedaSegunCasino(casino) || input.currency
          if (!PAY_CURRENCY_CODES.includes(currency)) return sendJson(response, 400, { error: 'Elegí una moneda válida.' })
          if ((montoUsaDecimales(currency) && Math.abs(input.amount * 100 - Math.round(input.amount * 100)) >= 1e-7) || (!montoUsaDecimales(currency) && !Number.isInteger(input.amount))) return sendJson(response, 400, { error: montoUsaDecimales(currency) ? `El monto en ${currency} admite hasta dos decimales.` : `El monto en ${currency} debe ser entero.` })
          const cases = await readData(payCasesFile)
          const agentName = String(actor.displayName || actor.name || actor.username || 'Agente').trim()
          const record = { id: randomBytes(16).toString('hex'), casinoId: String(casino.id), casino: casino.name, paymentMethod, registrationType, manualReason: registrationType === 'Manual' ? manualReason : '', playerId: input.playerId.trim(), transactionId: input.transactionId.trim(), externalOrderId, attachments, amount: input.amount, currency, operation: input.operation, createdAt: new Date().toISOString(), createdByUsername: actor.username, agentName, author: agentName }
          cases.push(record)
          await writeData(payCasesFile, cases)
          return sendJson(response, 201, record)
        } catch { return sendJson(response, 400, { error: 'No se pudo guardar el caso.' }) }
      })


      use('/api/pay/documento', async (request, response, next) => {
        if (!(await canUsePay(request))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (request.method === 'GET') {
          const [, casinoId = '', fileName = ''] = String(request.url || '').split('?')[0].split('/')
          if (!/^[a-zA-Z0-9_-]{1,80}$/.test(casinoId) || !/^[a-f0-9]{24}\.(xlsx|xls|csv|pdf|doc|docx)$/.test(fileName)) return sendJson(response, 404, { error: 'Documento no encontrado.' })
          const requestedName = new URL(request.url, 'http://localhost').searchParams.get('name') || fileName
          if (!await serveAsset(response, 'pay-documents', `${casinoId}/${fileName}`, {
            contentType: 'application/octet-stream', disposition: downloadDisposition('attachment', requestedName),
          })) return sendJson(response, 404, { error: 'Documento no encontrado.' })
          return
        }
        if (request.method !== 'POST') return next()
        const originalName = decodeURIComponent(String(request.headers['x-file-name'] || 'documento').slice(0, 180))
        const extension = path.extname(originalName).toLowerCase()
        if (!['.xlsx', '.xls', '.csv', '.pdf', '.doc', '.docx'].includes(extension)) return sendJson(response, 415, { error: 'Formato no permitido. Usá XLSX, XLS, CSV, PDF, DOC o DOCX.' })
        const casinoId = String(request.headers['x-casino-id'] || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
        if (!casinoId) return sendJson(response, 400, { error: 'Falta indicar el casino.' })
        const chunks = []
        let size = 0
        let tooLarge = false
        request.on('data', (chunk) => {
          size += chunk.length
          if (size > 25 * 1024 * 1024) { tooLarge = true; chunks.length = 0 }
          else if (!tooLarge) chunks.push(chunk)
        })
        request.on('end', async () => {
          if (tooLarge) return sendJson(response, 413, { error: 'El archivo no puede superar los 25 MB.' })
          if (!size) return sendJson(response, 400, { error: 'El archivo está vacío.' })
          const file = Buffer.concat(chunks)
          const hash = createHash('sha256').update(file).digest('hex').slice(0, 24)
          const fileName = `${hash}${extension}`
          if (!await persistUpload(response, 'pay-documents', `${casinoId}/${fileName}`, file)) return
          return sendJson(response, 200, { url: `/api/pay/documento/${casinoId}/${fileName}?name=${encodeURIComponent(path.basename(originalName))}`, name: path.basename(originalName), size })
        })
      })

      use('/api/documentos/imagen', async (request, response, next) => {
        if (request.method !== 'POST') {
          next()
          return
        }
        if ((await currentSessionUser(request))?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })

        const imageTypes = {
          'image/png': { extension: 'png', signature: (buffer) => buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
          'image/jpeg': { extension: 'jpg', signature: (buffer) => buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff },
          'image/webp': { extension: 'webp', signature: (buffer) => buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' },
          'image/gif': { extension: 'gif', signature: (buffer) => ['GIF87a', 'GIF89a'].includes(buffer.toString('ascii', 0, 6)) },
        }
        const contentType = String(request.headers['content-type'] || '').split(';')[0].toLowerCase()
        const imageType = imageTypes[contentType]
        if (!imageType) {
          response.statusCode = 415
          response.end(JSON.stringify({ error: 'Formato de imagen no permitido.' }))
          return
        }

        const chunks = []
        let totalBytes = 0
        let tooLarge = false
        request.on('data', (chunk) => {
          totalBytes += chunk.length
          if (totalBytes > 12 * 1024 * 1024) {
            tooLarge = true
            chunks.length = 0
            return
          }
          if (!tooLarge) chunks.push(chunk)
        })
        request.on('end', async () => {
          if (tooLarge) {
            response.statusCode = 413
            response.setHeader('Content-Type', 'application/json')
            response.end(JSON.stringify({ error: 'La imagen no puede superar los 12 MB.' }))
            return
          }

          const image = Buffer.concat(chunks)
          if (!image.length || !imageType.signature(image)) {
            response.statusCode = 400
            response.setHeader('Content-Type', 'application/json')
            response.end(JSON.stringify({ error: 'El archivo recibido no es una imagen válida.' }))
            return
          }

          const filename = `${createHash('sha256').update(image).digest('hex').slice(0, 20)}.${imageType.extension}`
          if (!await persistUpload(response, 'document-assets', `pegadas/${filename}`, image)) return
          response.setHeader('Content-Type', 'application/json')
          response.end(JSON.stringify({ url: `/document-assets/pegadas/${filename}` }))
        })
      })

      use('/api/documentos/importar', async (request, response, next) => {
        if (request.method !== 'POST') {
          next()
          return
        }
        if ((await currentSessionUser(request))?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })

        try {
          const config = await readData(configFile)
          const previousConfig = JSON.parse(JSON.stringify(config))
          const imported = []
          const failed = []

          for (const category of config.categories || []) {
            for (const document of category.documents || []) {
              if (!document.url) continue
              try {
                document.content = await importarTextoDocumento(document.url, document.title)
                if (new URL(document.url).hostname.endsWith('.p.clickup-attachments.com')) {
                  document.originalHtmlUrl = `/document-assets/${slugifyDocumentTitle(document.title)}/original.html`
                }
                imported.push(document.title)
              } catch (error) {
                if (document.title === 'Manual de Bancard' && !document.content?.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim()) {
                  document.content = ''
                }
                failed.push({ title: document.title, reason: error.message })
              }
            }
          }

          if (config.faqUrl) {
            try {
              config.faqContent = await importarTextoDocumento(config.faqUrl, config.faqLinkTitle || 'Preguntas frecuentes')
              imported.push(config.faqLinkTitle || 'Preguntas frecuentes')
            } catch (error) {
              failed.push({ title: config.faqLinkTitle || 'Preguntas frecuentes', reason: error.message })
            }
          }

          await writeData(configFile, config)
          if (!usesS3) limpiarCapturasSinReferencia(config)
          await recordWalletDocumentChanges(previousConfig, config, await currentSessionUser(request))
          response.setHeader('Content-Type', 'application/json')
          response.end(JSON.stringify({ config, imported, failed }))
        } catch {
          response.statusCode = 500
          response.setHeader('Content-Type', 'application/json')
          response.end(JSON.stringify({ error: 'No se pudieron importar los documentos.' }))
        }
      })

      use('/api/documentos/importar-individual', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = await currentSessionUser(request)
        if (actor?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const chunks = []
          for await (const chunk of request) chunks.push(chunk)
          const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (!await verifyPassword(String(input.password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
          const storedConfig = await readData(configFile)
          const previousConfig = JSON.parse(JSON.stringify(storedConfig))
          const config = input.config && Array.isArray(input.config.categories) ? input.config : storedConfig
          const category = (config.categories || []).find((item) => item.target === input.categoryTarget)
          const title = String(input.title || '').trim().slice(0, 200)
          if (!category || !title) return sendJson(response, 400, { error: 'Indicá un nombre y una categoría válida.' })
          let content
          let sourceUrl = ''
          if (input.url) {
            const url = String(input.url).trim()
            if (!/^https:\/\//i.test(url) || url.length > 4000) return sendJson(response, 400, { error: 'La URL debe comenzar con https://.' })
            const imported = await importarTextoDocumento(url, title)
            content = marked.parse(imported.content)
            sourceUrl = url
          } else {
            const raw = String(input.content || '')
            if (!raw || Buffer.byteLength(raw, 'utf8') > 50 * 1024 * 1024) return sendJson(response, 400, { error: 'El archivo está vacío o supera 50 MB.' })
            const isHtml = /\.html?$/i.test(String(input.fileName || '')) || /<\s*(?:html|body|h[1-6]|p|div|table)\b/i.test(raw)
            if (isHtml) {
              content = raw
            } else {
              content = `<p>${raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')).join('</p><p>')}</p>`
            }
          }
          content = documentoHtmlCompleto(content, title)
          input.originalHtmlUrl = await guardarHtmlImportado(category.target, title, content, Boolean(input.preserveHtml))
          const documents = category.documents || []
          const documentSlug = slugifyDocumentTitle(title)
          const existingIndex = documents.findIndex((item) => slugifyDocumentTitle(item.title || '') === documentSlug)
          const existing = existingIndex >= 0 ? documents[existingIndex] : null
          const document = {
            ...(existing || {}),
            id: existing?.id || randomBytes(16).toString('hex'),
            icon: existing?.icon || '📄',
            title,
            url: sourceUrl,
            content,
            ...(input.originalHtmlUrl ? { originalHtmlUrl: input.originalHtmlUrl } : {}),
          }
          category.documents = existingIndex >= 0
            ? documents.filter((item, index) => index === existingIndex || slugifyDocumentTitle(item.title || '') !== documentSlug).map((item, index) => index === existingIndex ? document : item)
            : [...documents, document]
          await writeData(configFile, config)
          await recordWalletDocumentChanges(previousConfig, config, actor)
          response.setHeader('Content-Type', 'application/json')
          response.end(JSON.stringify({ config, category: category.title, document }))
        } catch (error) {
          sendJson(response, 400, { error: error.message || 'No se pudo importar el documento.' })
        }
      })

      use('/api/documentos/guardar-html', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        if ((await currentSessionUser(request))?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const input = await readRequestBody(request)
          const categoryTarget = String(input.categoryTarget || '')
          const title = String(input.title || '').trim().slice(0, 200)
          const html = String(input.html || '')
          if (!categoryTarget || !title || !/<html\b/i.test(html)) return sendJson(response, 400, { error: 'El documento HTML no es válido.' })
          if (Buffer.byteLength(html, 'utf8') > 50 * 1024 * 1024) return sendJson(response, 413, { error: 'El documento no puede superar 50 MB.' })
          const originalHtmlUrl = await guardarHtmlImportado(categoryTarget, title, html, Boolean(input.preserveHtml))
          return sendJson(response, 200, { originalHtmlUrl })
        } catch (error) {
          return sendJson(response, 400, { error: error.message || 'No se pudo preparar el documento.' })
        }
      })

      use('/api/documentos/cargar-url', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        if ((await currentSessionUser(request))?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const input = await readRequestBody(request)
          let url = await validarUrlImportable(String(input.url || ''))
          let result
          for (let redirect = 0; redirect <= 5; redirect += 1) {
            result = await fetchPublicUrl(url, { redirect: 'manual', signal: AbortSignal.timeout(25000), headers: { Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9' } })
            if (![301, 302, 303, 307, 308].includes(result.status)) break
            const location = result.headers.get('location')
            if (!location || redirect === 5) throw new Error('El enlace tiene demasiadas redirecciones o no se pudo abrir.')
            url = await validarUrlImportable(new URL(location, url).toString())
          }
          if (!result?.ok) throw new Error(`No se pudo abrir el enlace (respuesta ${result?.status || 'desconocida'}).`)
          if (!/text\/(html|plain)|application\/(xhtml\+xml)/i.test(result.headers.get('content-type') || '')) throw new Error('El enlace no contiene una página HTML o texto compatible.')
          if (Number(result.headers.get('content-length') || 0) > 50 * 1024 * 1024) throw new Error('El documento supera el límite de 50 MB.')
          const html = await readLimitedText(result)
          if (!html.trim() || Buffer.byteLength(html, 'utf8') > 50 * 1024 * 1024) throw new Error('El documento está vacío o supera 50 MB.')
          return sendJson(response, 200, { html })
        } catch (error) {
          return sendJson(response, 400, { error: error.message || 'No se pudo cargar el enlace.' })
        }
      })

      use('/api/comunicados', async (request, response, next) => {
        if (request.method === 'GET') {
          response.setHeader('Content-Type', 'application/json')
          const actor = await currentSessionUser(request)
          if (!actor) return sendJson(response, 401, { error: 'Iniciá sesión para continuar.' })
          const items = await readData(comunicadosFile)
          response.end(JSON.stringify(actor.role === 'administrador' ? items : items.filter((item) => actor.projects?.includes(item.project || 'wallet'))))
          return
        }

        if (request.method === 'POST') {
          const actor = await currentSessionUser(request)
          if (actor?.role !== 'administrador') return sendJson(response, 403, { ok: false, error: 'Acceso denegado.' })
          let body = ''
          request.on('data', (chunk) => {
            body += chunk
          })
          request.on('end', bindDataContext(async () => {
            try {
              const comunicados = JSON.parse(body)
              if (!Array.isArray(comunicados)) {
                throw new Error('Formato inválido')
              }

              const previousCommunications = await readData(comunicadosFile)
              await writeData(comunicadosFile, comunicados)
              await recordCommunicationChanges(previousCommunications, comunicados, actor)
              response.setHeader('Content-Type', 'application/json')
              response.end(JSON.stringify({ ok: true }))
            } catch {
              response.statusCode = 400
              response.end(JSON.stringify({ ok: false }))
            }
          }))
          return
        }

        next()
      })

      use('/api/notificaciones', async (request, response, next) => {
        if (!['GET', 'POST'].includes(request.method)) return next()
        const actor = await currentSessionUser(request)
        if (!actor || actor.role !== 'agente') return sendJson(response, 403, { error: 'Las notificaciones están disponibles para agentes.' })
        const allowedProjects = new Set(actor.projects || [])
        const notifications = await readNotifications()
        const visible = notifications.filter((item) => allowedProjects.has(item.project))
        if (request.method === 'GET') {
          const recent = visible.slice(-60).reverse().map((item) => ({ ...item, read: (item.readBy || []).includes(actor.username), readBy: undefined }))
          return sendJson(response, 200, { notifications: recent, unreadCount: visible.filter((item) => !(item.readBy || []).includes(actor.username)).length })
        }
        try {
          const input = await readRequestBody(request)
          const selectedIds = input.markAll ? new Set(visible.map((item) => item.id)) : new Set(Array.isArray(input.ids) ? input.ids.filter((id) => typeof id === 'string') : [])
          for (const item of notifications) {
            if (!selectedIds.has(item.id) || !allowedProjects.has(item.project)) continue
            const readBy = new Set(item.readBy || [])
            readBy.add(actor.username)
            item.readBy = [...readBy]
          }
          await saveNotifications(notifications)
          return sendJson(response, 200, { ok: true })
        } catch { return sendJson(response, 400, { error: 'No se pudieron actualizar las notificaciones.' }) }
      })

      use('/api/auth/session', async (request, response, next) => {
        if (request.method !== 'GET') return next()
        const user = await currentSessionUser(request)
        if (!user) return sendJson(response, 401, { error: 'La sesión no está activa.' })
        return sendJson(response, 200, { user: safeUser(user, request) })
      })

      use('/api/auth/totp/setup', async (request, response, next) => {
        const actor = await currentSessionUser(request)
        if (!actor) return sendJson(response, 401, { error: 'Iniciá sesión para configurar el autenticador.' })
        try { totpEncryptionKey() } catch (error) { return sendJson(response, 503, { error: error.message }) }
        if (request.method === 'GET') {
          if (actor.totpSecret) return sendJson(response, 409, { error: 'La verificación en dos pasos ya está activada.' })
          for (const [username, pending] of pendingTotpSecrets) if (pending.expiresAt <= Date.now()) pendingTotpSecrets.delete(username)
          let pending = pendingTotpSecrets.get(actor.username)
          if (!pending || pending.expiresAt <= Date.now()) {
            pending = { secret: encodeBase32(randomBytes(20)), expiresAt: Date.now() + 10 * 60 * 1000 }
            pendingTotpSecrets.set(actor.username, pending)
          }
          const secret = pending.secret
          const label = encodeURIComponent(`Orbital Wallet:${actor.username}`)
          const issuer = encodeURIComponent('Orbital Wallet')
          return sendJson(response, 200, { secret, expiresAt: pending.expiresAt, provisioningUri: `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30` })
        }
        if (request.method !== 'POST') return next()
        const attemptKey = `totp-enable:${actor.username}`
        if (!allowAuthAction(attemptKey)) return sendJson(response, 429, { error: 'Demasiados códigos incorrectos. Intentá nuevamente en 15 minutos.' })
        try {
          const { code } = await readRequestBody(request)
          const pending = pendingTotpSecrets.get(actor.username)
          const acceptedStep = pending && verifyTotp(pending.secret, code)
          if (!pending || pending.expiresAt < Date.now() || !acceptFreshTotpStep(actor.username, acceptedStep)) return sendJson(response, 400, { error: 'El código no es válido, ya fue utilizado o venció. Generá una clave nueva e intentá otra vez.' })
          const users = await readUsers(), user = users.find((item) => item.username === actor.username)
          if (!user) return sendJson(response, 404, { error: 'No se encontró la cuenta.' })
          user.totpSecret = encryptTotpSecret(pending.secret)
          user.totpLastStep = acceptedStep
          await writeData(usuariosFile, users)
          pendingTotpSecrets.delete(actor.username)
          authActionAttempts.delete(attemptKey)
          await revokeUserSessions(actor.username)
          response.setHeader('Set-Cookie', 'orbital_admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0')
          return sendJson(response, 200, { ok: true, enabled: true })
        } catch (error) { return sendJson(response, 400, { error: error.message || 'No se pudo activar la verificación en dos pasos.' }) }
      })

      use('/api/auth/totp/disable', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = await currentSessionUser(request)
        if (!actor) return sendJson(response, 401, { error: 'La sesión venció. Iniciá sesión nuevamente.' })
        const attemptKey = `totp-disable:${actor.username}`
        if (!allowAuthAction(attemptKey)) return sendJson(response, 429, { error: 'Demasiados intentos. Intentá nuevamente en 15 minutos.' })
        try {
          const { password, code } = await readRequestBody(request)
          if (!await verifyPassword(String(password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña no es correcta.' })
          const acceptedStep = actor.totpSecret && verifyTotp(decryptTotpSecret(actor.totpSecret), code)
          if (!actor.totpSecret || !acceptFreshTotpStep(actor.username, acceptedStep, actor.totpLastStep)) return sendJson(response, 401, { error: 'El código de autenticación no es válido o ya fue utilizado.' })
          const users = await readUsers(), user = users.find((item) => item.username === actor.username)
          delete user.totpSecret
          delete user.totpLastStep
          await writeData(usuariosFile, users)
          authActionAttempts.delete(attemptKey)
          await revokeUserSessions(actor.username)
          response.setHeader('Set-Cookie', 'orbital_admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0')
          return sendJson(response, 200, { ok: true, enabled: false })
        } catch (error) { return sendJson(response, 400, { error: error.message || 'No se pudo desactivar OTP.' }) }
      })

      use('/api/auth/profile-email', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = await currentSessionUser(request)
        if (!actor) return sendJson(response, 401, { error: 'Iniciá sesión para actualizar tu correo.' })
        try {
          const attemptKey = `profile-email:${actor.username}`
          if (!allowAuthAction(attemptKey)) return sendJson(response, 429, { error: 'Demasiados intentos. Intentá nuevamente en 15 minutos.' })
          const { email, password, code } = await readRequestBody(request)
          const normalized = String(email || '').trim().toLowerCase()
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 254) return sendJson(response, 400, { error: 'Ingresá un correo electrónico válido.' })
          if (!await verifyPassword(String(password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña no es correcta.' })
          let acceptedStep = null
          if (actor.totpSecret && !localTotpBypassEnabled(request)) {
            acceptedStep = verifyTotp(decryptTotpSecret(actor.totpSecret), code)
            if (!acceptFreshTotpStep(actor.username, acceptedStep, actor.totpLastStep)) return sendJson(response, 401, { error: 'El código de autenticación no es válido o ya fue utilizado.' })
          }
          const users = await readUsers()
          if (users.some((user) => user.username !== actor.username && String(user.email || '').toLowerCase() === normalized)) return sendJson(response, 409, { error: 'Ese correo ya está asociado a otra cuenta.' })
          const user = users.find((item) => item.username === actor.username)
          user.email = normalized
          user.mustSetEmail = false
          if (acceptedStep !== null) user.totpLastStep = acceptedStep
          await writeData(usuariosFile, users)
          authActionAttempts.delete(attemptKey)
          return sendJson(response, 200, { ok: true, email: normalized, user: safeUser(user, request) })
        } catch { return sendJson(response, 400, { error: 'No se pudo guardar el correo.' }) }
      })

      use('/api/admin/users/session-history', async (request, response, next) => {
        if (request.method !== 'GET') return next()
        if ((await currentSessionUser(request))?.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede consultar el historial de sesiones.' })
        return sendJson(response, 200, (await readUserSessionHistory()).sort((a, b) => new Date(b.loginAt) - new Date(a.loginAt)))
      })

      use('/api/admin/users/login-attempts', async (request, response, next) => {
        if (request.method !== 'GET') return next()
        if ((await currentSessionUser(request))?.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede consultar los intentos de acceso.' })
        return sendJson(response, 200, (await readUserLoginAttempts()).sort((a, b) => new Date(b.attemptedAt) - new Date(a.attemptedAt)))
      })

      use('/api/admin/users/deletion-history', async (request, response, next) => {
        if (request.method !== 'GET') return next()
        if ((await currentSessionUser(request))?.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede consultar el historial de bajas.' })
        const history = await readData(userDeletionHistoryFile)
        return sendJson(response, 200, history.sort((a, b) => new Date(b.deletedAt) - new Date(a.deletedAt)))
      })

      use('/api/admin/users/security-audit', async (request, response, next) => {
        if (request.method !== 'GET') return next()
        if ((await currentSessionUser(request))?.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede consultar la auditoría de seguridad.' })
        const history = await readData(userSecurityAuditFile)
        return sendJson(response, 200, history.sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt)))
      })

      use('/api/admin/users/reset-totp', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = await currentSessionUser(request)
        if (actor?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const { username, reason } = await readRequestBody(request)
          if (typeof username !== 'string' || !TOTP_RESET_REASONS.includes(reason)) return sendJson(response, 400, { error: 'Elegí un motivo específico para restablecer el 2FA.' })
          const users = await readUsers()
          const user = users.find((item) => item.username === username && ['administrador', 'agente'].includes(item.role))
          if (!user) return sendJson(response, 404, { error: 'No se encontró el usuario.' })
          const hadTotp = Boolean(user.totpSecret)
          delete user.totpSecret
          delete user.totpLastStep
          pendingTotpSecrets.delete(user.username)
          acceptedTotpSteps.delete(user.username)
          await recordUserSecurityAudit(users, {
            action: 'totp-reset', username: user.username, displayName: String(user.displayName || user.name || user.username),
            reason, hadTotp, performedBy: String(actor.displayName || actor.name || actor.username), performedByUsername: actor.username,
          })
          await revokeUserSessions(user.username)
          return sendJson(response, 200, { ok: true, user: safeUser(user, request) })
        } catch { return sendJson(response, 400, { error: 'No se pudo restablecer el 2FA ni registrar la acción.' }) }
      })

      use('/api/auth/login', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        try {
          const { username, password, otp } = await readRequestBody(request)
          if (typeof username !== 'string' || username.length > 254 || typeof password !== 'string' || password.length > 1024) return sendJson(response, 400, { error: 'Credenciales inválidas.' })
          const normalizedUsername = username.trim()
          const ipKey = `ip:${await resolveClientIp(request)}`
          let users = await readUsers()
          let user = users.find((item) => item.username === normalizedUsername || String(item.email || '').toLowerCase() === normalizedUsername.toLowerCase())
          const accountKey = `account:${user?.username || normalizedUsername}`
          if (user && clearExpiredLockout(user)) await writeData(usuariosFile, users)
          const ipAllowed = allowLogin(ipKey, 60)
          if (!ipAllowed) {
            const blockedUntilMs = loginAttempts.get(ipKey)?.until || Date.now() + LOGIN_WINDOW
            const blockedUntil = new Date(blockedUntilMs).toISOString()
            await recordFailedLogin({ username: normalizedUsername, result: 'Bloqueo temporal por exceso de intentos', blockType: 'temporal', blockedUntil })
            response.setHeader('Retry-After', String(Math.max(1, Math.ceil((blockedUntilMs - Date.now()) / 1000))))
            return sendJson(response, 429, { error: 'Demasiados intentos. Intentá nuevamente más tarde.' })
          }
          if (user?.locked || user?.blockedByAdmin) {
            const permanent = Boolean(user.permanentLock || user.blockedByAdmin)
            const blockedUntilMs = user.lockedUntil ? Date.parse(user.lockedUntil) : 0
            if (!permanent && blockedUntilMs > Date.now()) response.setHeader('Retry-After', String(Math.max(1, Math.ceil((blockedUntilMs - Date.now()) / 1000))))
            await recordFailedLogin({ username: normalizedUsername, result: permanent ? 'Intento de acceso a cuenta bloqueada permanentemente' : 'Intento durante bloqueo temporal', blockType: permanent ? 'permanente' : 'temporal', blockedUntil: user.lockedUntil })
            return sendJson(response, 423, { error: permanent ? 'La cuenta está bloqueada permanentemente. Contactá a otro administrador para restablecer el acceso.' : `La cuenta está bloqueada temporalmente hasta ${new Date(user.lockedUntil).toLocaleString('es-PY', { timeZone: 'America/Asuncion' })}.` })
          }
          const accountAllowed = allowLogin(accountKey, 10)
          if (!accountAllowed) {
            const blockedUntilMs = loginAttempts.get(accountKey)?.until || Date.now() + LOGIN_WINDOW
            const blockedUntil = new Date(blockedUntilMs).toISOString()
            await recordFailedLogin({ username: normalizedUsername, result: 'Bloqueo temporal por exceso de intentos', blockType: 'temporal', blockedUntil })
            response.setHeader('Retry-After', String(Math.max(1, Math.ceil((blockedUntilMs - Date.now()) / 1000))))
            return sendJson(response, 429, { error: 'Demasiados intentos. Intentá nuevamente más tarde.' })
          }
          if (activeLogins >= 4) return sendJson(response, 429, { error: 'Intentá nuevamente en unos segundos.' })
          const checkedHash = user?.passwordHash
          activeLogins++
          let valid
          try { valid = await verifyLoginPassword(password, user?.passwordHash) }
          finally { activeLogins-- }
          users = await readUsers()
          user = users.find((item) => item.username === normalizedUsername || String(item.email || '').toLowerCase() === normalizedUsername.toLowerCase())
          valid = valid && user?.passwordHash === checkedHash
          if (!user) {
            await recordFailedLogin({ username: normalizedUsername, result: 'Credenciales incorrectas' })
            return sendJson(response, 401, { error: 'Usuario o contraseña incorrectos.' })
          }
          if (clearExpiredLockout(user)) await writeData(usuariosFile, users)
          if (user.locked || user.blockedByAdmin) {
            const permanent = Boolean(user.permanentLock || user.blockedByAdmin)
            const blockedUntilMs = user.lockedUntil ? Date.parse(user.lockedUntil) : 0
            if (!permanent && blockedUntilMs > Date.now()) response.setHeader('Retry-After', String(Math.max(1, Math.ceil((blockedUntilMs - Date.now()) / 1000))))
            return sendJson(response, 423, { error: permanent ? 'La cuenta está bloqueada permanentemente. Contactá a otro administrador para restablecer el acceso.' : 'La cuenta está bloqueada temporalmente. Intentá nuevamente cuando finalice el plazo.' })
          }
          if (!valid) {
            const lock = await registerFailedPassword(user, users)
            if (lock.locked) {
              const permanent = lock.permanent
              if (lock.blockedUntil) response.setHeader('Retry-After', String(Math.max(1, Math.ceil((Date.parse(lock.blockedUntil) - Date.now()) / 1000))))
              return sendJson(response, 423, { error: permanent ? 'Cuenta bloqueada permanentemente tras reincidir en intentos fallidos. Contactá a otro administrador para restablecer el acceso.' : `Se alcanzaron 3 intentos fallidos. Cuenta bloqueada hasta ${new Date(lock.blockedUntil).toLocaleString('es-PY', { timeZone: 'America/Asuncion' })}.` })
            }
            return sendJson(response, 401, { error: 'Usuario o contraseña incorrectos.' })
          }

          if (user.totpSecret && !localTotpBypassEnabled(request)) {
            let acceptedStep = null
            try { acceptedStep = verifyTotp(decryptTotpSecret(user.totpSecret), otp) } catch { acceptedStep = null }
            if (!acceptFreshTotpStep(user.username, acceptedStep, user.totpLastStep)) {
              await recordFailedLogin({ username: normalizedUsername, result: 'Código de autenticación incorrecto' })
              return sendJson(response, 401, { otpRequired: true, error: otp ? 'El código de autenticación no es válido.' : 'Ingresá el código de 6 dígitos de tu aplicación de autenticación.' })
            }
            user.totpLastStep = acceptedStep
          }

          if (Date.now() - Date.parse(user.passwordChangedAt) >= PASSWORD_MAX_AGE) user.mustChangePassword = true

          user.failedAttempts = 0
          user.locked = false
          user.lockedUntil = null
          await writeData(usuariosFile, users)
          loginAttempts.delete(accountKey)
          await issueSession(user, response, request)
          return sendJson(response, 200, { user: safeUser(user, request) })
        } catch {
          return sendJson(response, 400, { error: 'No se pudo procesar el inicio de sesión.' })
        }
      })

      use('/api/auth/logout', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const token = request.headers.cookie?.match(/(?:^|;\s*)orbital_admin_session=([^;]+)/)?.[1]
        if (token) {
          await closeUserSession(authSessions.get(token))
          authSessions.delete(token)
        }
        response.setHeader('Set-Cookie', 'orbital_admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0')
        return sendJson(response, 200, { ok: true })
      })

      use('/api/auth/recover-password/verify', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        try {
          const { email, code } = await readRequestBody(request)
          const normalizedEmail = String(email || '').trim().toLowerCase()
          const attemptKey = `recover-password:${normalizedEmail || 'empty'}`
          if (!allowAuthAction(attemptKey)) return sendJson(response, 429, { error: 'Demasiados intentos. Intentá nuevamente en 15 minutos.' })
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || normalizedEmail.length > 254) return sendJson(response, 400, { error: 'Ingresá un correo electrónico válido.' })
          const users = await readUsers()
          const user = users.find((item) => String(item.email || '').trim().toLowerCase() === normalizedEmail && ['administrador', 'agente'].includes(item.role))
          if (!user?.totpSecret) return sendJson(response, 401, { error: 'No se pudo validar la cuenta o el código de autenticación.' })
          let acceptedStep = null
          try { acceptedStep = verifyTotp(decryptTotpSecret(user.totpSecret), code) } catch { acceptedStep = null }
          if (!acceptFreshTotpStep(user.username, acceptedStep, user.totpLastStep)) return sendJson(response, 401, { error: 'No se pudo validar la cuenta o el código de autenticación.' })
          user.totpLastStep = acceptedStep
          await writeData(usuariosFile, users)
          for (const [token, challenge] of pendingPasswordRecoveries) if (challenge.expiresAt <= Date.now()) pendingPasswordRecoveries.delete(token)
          if (pendingPasswordRecoveries.size >= 10000) return sendJson(response, 429, { error: 'No se pudo iniciar la recuperación. Intentá nuevamente más tarde.' })
          const recoveryToken = randomBytes(32).toString('hex')
          pendingPasswordRecoveries.set(recoveryToken, { username: user.username, email: normalizedEmail, expiresAt: Date.now() + 10 * 60 * 1000, attempts: 0 })
          return sendJson(response, 200, { recoveryToken, expiresAt: Date.now() + 10 * 60 * 1000 })
        } catch { return sendJson(response, 400, { error: 'No se pudo verificar la cuenta.' }) }
      })

      use('/api/auth/recover-password/complete', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        try {
          const { recoveryToken, password } = await readRequestBody(request)
          const challenge = pendingPasswordRecoveries.get(String(recoveryToken || ''))
          if (!challenge || challenge.expiresAt <= Date.now()) {
            if (recoveryToken) pendingPasswordRecoveries.delete(String(recoveryToken))
            return sendJson(response, 401, { error: 'La verificación venció. Volvé a verificar tu correo y código.' })
          }
          challenge.attempts++
          if (challenge.attempts > 5) { pendingPasswordRecoveries.delete(String(recoveryToken)); return sendJson(response, 429, { error: 'Se superó el límite de intentos. Volvé a verificar tu cuenta.' }) }
          if (typeof password !== 'string' || password.trim().length < 8 || password.length > 1024) return sendJson(response, 400, { error: 'La contraseña debe tener entre 8 y 1024 caracteres.' })
          const users = await readUsers()
          const user = users.find((item) => item.username === challenge.username)
          if (!user) { pendingPasswordRecoveries.delete(String(recoveryToken)); return sendJson(response, 401, { error: 'La verificación venció. Volvé a iniciar la recuperación.' }) }
          user.passwordHash = hashPassword(password.trim())
          user.passwordChangedAt = new Date().toISOString()
          user.mustChangePassword = false
          user.failedAttempts = 0
          user.locked = false
          user.lockedUntil = null
          await recordUserSecurityAudit(users, {
            action: 'password-recovery', username: user.username, displayName: String(user.displayName || user.name || user.username),
            email: challenge.email, performedBy: String(user.displayName || user.name || user.username), performedByUsername: user.username,
          })
          await revokeUserSessions(user.username)
          pendingPasswordRecoveries.delete(String(recoveryToken))
          return sendJson(response, 200, { ok: true })
        } catch { return sendJson(response, 400, { error: 'No se pudo guardar la nueva contraseña.' }) }
      })

      use('/api/auth/change-password', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = await currentSessionUser(request)
        if (!actor) return sendJson(response, 401, { error: 'La sesión venció. Iniciá sesión nuevamente.' })
        try {
          const { password, currentPassword } = await readRequestBody(request)
          if (!actor.mustChangePassword && !await verifyPassword(String(currentPassword || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña actual no es correcta.' })
          if (typeof password !== 'string' || password.trim().length < 8) return sendJson(response, 400, { error: 'La contraseña debe tener al menos 8 caracteres.' })
          const users = await readUsers()
          const user = users.find((item) => item.username === actor.username)
          user.passwordHash = hashPassword(password.trim())
          user.passwordChangedAt = new Date().toISOString()
          user.mustChangePassword = false
          user.failedAttempts = 0
          user.locked = false
          await writeData(usuariosFile, users)
          await revokeUserSessions(user.username)
          await issueSession(user, response, request)
          return sendJson(response, 200, { ok: true })
        } catch {
          return sendJson(response, 400, { error: 'No se pudo guardar la nueva contraseña.' })
        }
      })

      use('/api/admin/users/reset-password', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = await currentSessionUser(request)
        if (actor?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const { username, password } = await readRequestBody(request)
          if (typeof password !== 'string' || password.length < 12) return sendJson(response, 400, { error: 'La contraseña temporal debe tener al menos 12 caracteres.' })
          const users = await readUsers()
          const user = users.find((item) => item.username === username)
          if (!user) return sendJson(response, 404, { error: 'No se encontró el usuario.' })
          user.passwordHash = hashPassword(password)
          user.passwordChangedAt = new Date().toISOString()
          user.failedAttempts = 0
          user.locked = false
          user.lockoutLevel = 0
          user.lockedUntil = null
          user.permanentLock = false
          user.blockedByAdmin = false
          user.mustChangePassword = true
          await writeData(usuariosFile, users)
          await revokeUserSessions(user.username)
          return sendJson(response, 200, { ok: true, user: safeUser(user, request) })
        } catch {
          return sendJson(response, 400, { error: 'No se pudo restablecer la contraseña.' })
        }
      })

      use('/api/admin/users/unlock', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = await currentSessionUser(request)
        if (actor?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const { username } = await readRequestBody(request)
          const users = await readUsers()
          const user = users.find((item) => item.username === username)
          if (!user) return sendJson(response, 404, { error: 'No se encontró el usuario.' })
          clearExpiredLockout(user)
          if (!user.permanentLock && !user.blockedByAdmin) return sendJson(response, 409, { error: 'Los bloqueos temporales se levantan automáticamente al vencer.' })
          user.failedAttempts = 0
          user.locked = false
          user.lockoutLevel = 0
          user.lockedUntil = null
          user.permanentLock = false
          user.blockedByAdmin = false
          await writeData(usuariosFile, users)
          return sendJson(response, 200, { ok: true, user: safeUser(user, request) })
        } catch {
          return sendJson(response, 400, { error: 'No se pudo desbloquear el usuario.' })
        }
      })

      use('/api/usuarios', async (request, response, next) => {
        if (!['GET', 'POST'].includes(request.method)) return next()
        const actor = await currentSessionUser(request)
        if (request.method === 'GET') {
          if (!actor || actor.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
          const users = await readUsers()
          let expired = false
          for (const user of users) if (clearExpiredLockout(user)) expired = true
          if (expired) await writeData(usuariosFile, users)
          return sendJson(response, 200, users.map(safeUser))
        }
        if (actor?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const requestData = await readRequestBody(request)
          const submittedUsers = Array.isArray(requestData) ? requestData : requestData?.users
          const deletionReasons = Array.isArray(requestData) ? {} : requestData?.deletions
          const currentUsers = await readUsers()
          const allowedProjects = new Set(['wallet', 'pay', ...(await readCustomModuleIds())])
          if (!Array.isArray(submittedUsers) || submittedUsers.some((user) =>
            typeof user.username !== 'string' || !['administrador', 'agente'].includes(user.role) ||
            (user.projects !== undefined && (!Array.isArray(user.projects) || user.projects.some((project) => !allowedProjects.has(project))))
          )) throw new Error('Formato inválido')

          const updatedUsers = submittedUsers.map((user) => {
            const previous = currentUsers.find((item) => item.username === user.username)
            const nextUser = {
              ...(previous || {}),
              ...user,
              projects: Array.isArray(user.projects) ? [...new Set(user.projects)] : previous?.projects || [],
              failedAttempts: previous?.failedAttempts || 0,
              locked: previous?.locked || false,
              lockoutLevel: previous?.lockoutLevel || 0,
              lockedUntil: previous?.lockedUntil || null,
              permanentLock: previous?.permanentLock || previous?.blockedByAdmin || false,
              blockedByAdmin: previous?.blockedByAdmin || false,
            }
            if (!previous) {
              // New accounts must complete the same email-then-OTP onboarding,
              // even if a client submits prefilled email or authenticator fields.
              nextUser.email = ''
              nextUser.mustSetEmail = true
              delete nextUser.totpSecret
              delete nextUser.totpLastStep
            }
            if (typeof user.password === 'string' && user.password.length >= 8) {
              nextUser.passwordHash = hashPassword(user.password)
              nextUser.mustChangePassword = Boolean(user.mustChangePassword)
            }
            if (!previous) nextUser.mustChangePassword = true
            delete nextUser.password
            if (!previous && !nextUser.passwordHash) throw new Error('Falta contraseña para el nuevo usuario.')
            return nextUser
          })
          if (!updatedUsers.some((user) => user.role === 'administrador')) throw new Error('Debe quedar al menos un administrador.')
          const removedUsers = currentUsers.filter((user) => !updatedUsers.some((updated) => updated.username === user.username))
          if (removedUsers.length && (!deletionReasons || removedUsers.some((user) => !userDeletionReasons.has(deletionReasons[user.username])))) {
            return sendJson(response, 400, { ok: false, error: 'Cada usuario eliminado debe tener un motivo de baja válido.' })
          }
          const deletionHistory = removedUsers.length ? await readData(userDeletionHistoryFile) : []
          const deletionRecords = removedUsers.map((user) => ({
            id: randomBytes(12).toString('hex'), username: user.username, displayName: user.displayName || user.name || user.username,
            role: user.role, deletedAt: new Date().toISOString(), reason: deletionReasons[user.username], deletedBy: actor.username,
          }))
          for (const oldUser of currentUsers) {
            const updated = updatedUsers.find((item) => item.username === oldUser.username)
            if (!updated || oldUser.passwordHash !== updated.passwordHash || oldUser.role !== updated.role || JSON.stringify(oldUser.projects) !== JSON.stringify(updated.projects) || updated.blockedByAdmin || updated.locked) await revokeUserSessions(oldUser.username)
          }
          if (deletionRecords.length) {
            await writeData(userDeletionHistoryFile, [...deletionHistory, ...deletionRecords].slice(-5000))
            try { await writeData(usuariosFile, updatedUsers) }
            catch (error) { await writeData(userDeletionHistoryFile, deletionHistory); throw error }
          } else await writeData(usuariosFile, updatedUsers)
          return sendJson(response, 200, { ok: true, users: updatedUsers.map(safeUser) })
        } catch {
          return sendJson(response, 400, { ok: false, error: 'No se pudieron guardar los usuarios.' })
        }
      })
    },
    // Keep API routes available in the single-instance Compose deployment and local build preview.
    configurePreviewServer(server) {
      return comunicadosApi().configureServer(server)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [comunicadosApi(), previewContentSecurityPolicy(), react()],
  optimizeDeps: {
    include: ['exceljs'],
  },
  preview: {
    allowedHosts: ['ddhsgtasufr.duckdns.org', 'localhost', '127.0.0.1'],
  },
  server: {
    host: '127.0.0.1',
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/**', '**/public/document-assets/**', '**/dist/**'] },
  },
})
