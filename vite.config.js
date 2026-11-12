import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { sanitizeDocument, validateImportUrl, fetchPublicUrl, readLimitedText, documentCsp } from './server/security.js'
import fs from 'node:fs'
import path from 'node:path'
import TurndownService from 'turndown'
import { PAY_CURRENCY_CODES, PAY_CURRENCIES_WITHOUT_DECIMALS } from './src/payCurrencies.js'

const comunicadosFile = path.resolve(process.cwd(), 'data/comunicados.json')
const configFile = path.resolve(process.cwd(), 'data/site-config.json')
const simulatorConfigFile = path.resolve(process.cwd(), 'data/simulator-config.json')
const usuariosFile = path.resolve(process.cwd(), 'data/usuarios.json')
const payCasinosFile = path.resolve(process.cwd(), 'data/pay-casinos.json')
const payCasesFile = path.resolve(process.cwd(), 'data/pay-cases.json')
const deletedPayCasesFile = path.resolve(process.cwd(), 'data/pay-casos-eliminados.json')
const payCaseChangeRequestsFile = path.resolve(process.cwd(), 'data/pay-casos-solicitudes.json')
const payCaseImagesDirectory = path.resolve(process.cwd(), 'data/pay-casos-imagenes')
const payGuidesFile = path.resolve(process.cwd(), 'data/pay-guides.json')
const notificationsFile = path.resolve(process.cwd(), 'data/notificaciones.json')
const portalsFile = path.resolve(process.cwd(), 'data/portales.json')
const modulesFile = path.resolve(process.cwd(), 'data/modulos.json')
const userSessionHistoryFile = path.resolve(process.cwd(), 'data/usuarios-sesiones.json')
const userLoginAttemptsFile = path.resolve(process.cwd(), 'data/usuarios-intentos-acceso.json')
const authSessions = new Map()
const scryptAsync = promisify(scrypt)
const loginAttempts = new Map()
const LOGIN_WINDOW = 15 * 60 * 1000
let activeLogins = 0

function revokeUserSessions(username) {
  for (const [token, session] of authSessions) {
    if (session.username !== username) continue
    closeUserSession(session, 'Credenciales o permisos modificados')
    authSessions.delete(token)
  }
}

function issueSession(user, response, request) {
  for (const [token, session] of authSessions) {
    if (session.expiresAt <= Date.now()) {
      closeUserSession(session, 'Sesión vencida')
      authSessions.delete(token)
    }
  }
  const token = randomBytes(32).toString('hex')
  const session = { username: user.username, expiresAt: Date.now() + 8 * 60 * 60 * 1000, historyId: randomBytes(12).toString('hex') }
  const history = readUserSessionHistory()
  history.push({ id: session.historyId, username: user.username, displayName: String(user.displayName || user.name || user.username), role: user.role, loginAt: new Date().toISOString(), logoutAt: null, logoutReason: null })
  fs.writeFileSync(userSessionHistoryFile, JSON.stringify(history.slice(-5000), null, 2))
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

async function verifyLoginPassword(password, storedHash) {
  const [salt, hex] = String(storedHash || '').split(':')
  const expected = Buffer.from(hex || '', 'hex')
  // Unknown accounts perform the same expensive operation to reduce enumeration.
  const actual = await scryptAsync(password, salt || 'orbital-invalid-user', 64)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

function readUserSessionHistory() {
  if (!fs.existsSync(userSessionHistoryFile)) return []
  try {
    const history = JSON.parse(fs.readFileSync(userSessionHistoryFile, 'utf8'))
    return Array.isArray(history) ? history : []
  } catch { return [] }
}

function readUserLoginAttempts() {
  if (!fs.existsSync(userLoginAttemptsFile)) return []
  try {
    const attempts = JSON.parse(fs.readFileSync(userLoginAttemptsFile, 'utf8'))
    return Array.isArray(attempts) ? attempts : []
  } catch { return [] }
}

function recordFailedLogin({ username, result, blockType = null, blockedUntil = null }) {
  const attempts = readUserLoginAttempts()
  attempts.push({ id: randomBytes(12).toString('hex'), username: String(username || '').trim() || '(vacío)', attemptedAt: new Date().toISOString(), result, blockType, blockedUntil })
  fs.writeFileSync(userLoginAttemptsFile, JSON.stringify(attempts.slice(-5000), null, 2))
}

function closeUserSession(session, logoutReason = 'Cierre de sesión') {
  if (!session?.historyId) return
  const history = readUserSessionHistory()
  const entry = history.find((item) => item.id === session.historyId)
  if (entry && !entry.logoutAt) {
    entry.logoutAt = new Date().toISOString()
    entry.logoutReason = logoutReason
    fs.writeFileSync(userSessionHistoryFile, JSON.stringify(history.slice(-5000), null, 2))
  }
  session.historyId = null
}

function closeOrphanedUserSessions() {
  const history = readUserSessionHistory()
  const timestamp = new Date().toISOString()
  let changed = false
  for (const entry of history) {
    if (!entry.logoutAt) {
      entry.logoutAt = timestamp
      entry.logoutReason = 'Cierre por reinicio del servidor'
      changed = true
    }
  }
  if (changed) fs.writeFileSync(userSessionHistoryFile, JSON.stringify(history.slice(-5000), null, 2))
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

function readCustomModuleIds() {
  try {
    const modules = JSON.parse(fs.readFileSync(modulesFile, 'utf8'))
    return Array.isArray(modules) ? modules.map((module) => module?.id).filter((id) => typeof id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(id)) : []
  } catch { return [] }
}

function readUsers() {
  const users = JSON.parse(fs.readFileSync(usuariosFile, 'utf8'))
  let changed = false
  for (const user of users) {
    if (user.password) {
      user.passwordHash = hashPassword(user.password)
      delete user.password
      changed = true
    }
    user.failedAttempts = Number.isInteger(user.failedAttempts) ? user.failedAttempts : 0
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
      user.projects = ['wallet', 'pay']
      changed = true
    } else {
      const allowedProjects = new Set(['wallet', 'pay', ...readCustomModuleIds()])
      const projects = user.projects.filter((project) => allowedProjects.has(project))
      if (projects.length !== user.projects.length) changed = true
      user.projects = projects
    }
  }
  if (changed) fs.writeFileSync(usuariosFile, JSON.stringify(users, null, 2))
  return users
}

function clearExpiredLockout(user) {
  if (!user?.locked || user.permanentLock || user.blockedByAdmin || !user.lockedUntil || Date.parse(user.lockedUntil) > Date.now()) return false
  user.failedAttempts = 0
  user.locked = false
  user.lockedUntil = null
  return true
}

function registerFailedPassword(user, users) {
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
    revokeUserSessions(user.username)
  } else {
    result = `Credenciales incorrectas (${user.failedAttempts}/3)`
  }
  fs.writeFileSync(usuariosFile, JSON.stringify(users, null, 2))
  recordFailedLogin({ username: user.username, result, blockType, blockedUntil })
  return { locked: user.locked, permanent: user.permanentLock, blockedUntil }
}

function safeUser(user) {
  const publicUser = { ...user }
  delete publicUser.password
  delete publicUser.passwordHash
  delete publicUser.sessionToken
  return publicUser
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

function currentSessionUser(request) {
  const token = request.headers.cookie?.match(/(?:^|;\s*)orbital_admin_session=([^;]+)/)?.[1]
  const session = token && authSessions.get(token)
  if (!session || session.expiresAt <= Date.now()) {
    if (token) {
      closeUserSession(session, 'Sesión vencida')
      authSessions.delete(token)
    }
    return null
  }
  const user = readUsers().find((item) => item.username === session.username)
  if (!user || user.locked || user.blockedByAdmin) {
    closeUserSession(session, 'Sesión invalidada')
    authSessions.delete(token)
    return null
  }
  return { ...user, sessionToken: token }
}

function sendJson(response, status, data) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify(data))
}

function readNotifications() {
  if (!fs.existsSync(notificationsFile)) return []
  try {
    const notifications = JSON.parse(fs.readFileSync(notificationsFile, 'utf8'))
    return Array.isArray(notifications) ? notifications : []
  } catch { return [] }
}

function saveNotifications(notifications) {
  fs.writeFileSync(notificationsFile, JSON.stringify(notifications.slice(-500), null, 2))
}

function publishNotifications(events, actor) {
  if (!events.length) return
  const author = String(actor?.displayName || actor?.name || actor?.username || 'Administración')
  const timestamp = new Date().toISOString()
  const notifications = readNotifications()
  notifications.push(...events.map((event) => ({
    id: randomBytes(12).toString('hex'),
    ...event,
    author,
    createdAt: timestamp,
    readBy: [],
  })))
  saveNotifications(notifications)
}

function plainText(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim()
}

function recordGuideChanges(previousGuides, nextGuides, actor) {
  const previous = new Map((previousGuides || []).map((guide) => [String(guide.id), guide]))
  const next = new Map((nextGuides || []).map((guide) => [String(guide.id), guide]))
  const events = []
  for (const [id, guide] of next) {
    const oldGuide = previous.get(id)
    const signature = (item) => createHash('sha256').update(JSON.stringify({ title: item.title, kind: item.kind, description: item.description, steps: item.steps, content: item.content, htmlDocument: item.htmlDocument, sourceUrl: item.sourceUrl, attachment: item.attachment })).digest('hex')
    if (!oldGuide) events.push({ project: 'pay', title: `Nueva guía: ${guide.title}`, summary: `${actor?.displayName || actor?.name || 'Administración'} agregó una guía de Orbital Pay.`, href: `/orbital-pay/guia/${encodeURIComponent(id)}` })
    else if (signature(oldGuide) !== signature(guide)) events.push({ project: 'pay', title: `Guía actualizada: ${guide.title}`, summary: `${actor?.displayName || actor?.name || 'Administración'} modificó una guía de Orbital Pay.`, href: `/orbital-pay/guia/${encodeURIComponent(id)}` })
  }
  for (const [id, guide] of previous) {
    if (!next.has(id)) events.push({ project: 'pay', title: `Guía eliminada: ${guide.title}`, summary: `${actor?.displayName || actor?.name || 'Administración'} eliminó una guía de Orbital Pay.`, href: '/orbital-pay#documentacion' })
  }
  publishNotifications(events, actor)
}

function recordWalletDocumentChanges(previousConfig, nextConfig, actor) {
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
  publishNotifications(events, actor)
}

function recordCommunicationChanges(previousItems, nextItems, actor) {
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
  publishNotifications(events, actor)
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

function guardarHtmlImportado(categoryTarget, title, html, preserveHtml = false) {
  const safeFileKey = createHash('sha256').update(`${categoryTarget}:${title}:${html}`).digest('hex').slice(0, 24)
  const importDirectory = path.resolve(process.cwd(), 'public', 'document-assets', 'importados')
  fs.mkdirSync(importDirectory, { recursive: true })
  fs.writeFileSync(path.join(importDirectory, `${safeFileKey}.html`), sanitizeDocument(preserveHtml ? String(html) : htmlSoloLectura(html)))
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
  const imageDirectory = path.resolve(process.cwd(), 'public', 'document-assets', slug)
  if (sourceHost.endsWith('.p.clickup-attachments.com') && /<\s*html\b/i.test(sourceText)) {
    fs.mkdirSync(imageDirectory, { recursive: true })
    fs.writeFileSync(path.join(imageDirectory, 'original.html'), sourceText)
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
        fs.mkdirSync(imageDirectory, { recursive: true })
        fs.writeFileSync(path.join(imageDirectory, filename), imageBytes)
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
  return markdown
}

async function validarUrlImportable(value) {
  return (await validateImportUrl(value)).url
}

function guardarImagenGuia(bytes, contentType, slug) {
  const extension = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' })[contentType.split(';')[0].toLowerCase()]
  if (!extension || !bytes.length || bytes.length > 5 * 1024 * 1024) return ''
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 20)
  const directory = path.resolve(process.cwd(), 'public', 'document-assets', 'pay-guides', slug)
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(path.join(directory, `${hash}.${extension}`), bytes)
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
      const localImage = guardarImagenGuia(Buffer.from(dataImage[2], 'base64'), type, documentSlug)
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
    configureServer(server) {
      closeOrphanedUserSessions()
      server.middlewares.use(async (request, response, next) => {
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
          const limit = pathname.startsWith('/api/auth/') ? 8192 : 64 * 1024 * 1024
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
        const actor = currentSessionUser(request)
        if (actor?.mustChangePassword && pathname.startsWith('/api/') && !['/api/auth/session', '/api/auth/logout', '/api/auth/change-password'].includes(pathname)) return sendJson(response, 403, { error: 'Cambiá tu contraseña temporal para continuar.' })
        if (!pathname.startsWith('/document-assets/')) return next()
        if (!actor) return sendJson(response, 401, { error: 'Iniciá sesión para acceder al documento.' })
        if (!['GET', 'HEAD'].includes(request.method)) return sendJson(response, 405, { error: 'Método no permitido.' })
        // Serve the persistent volume in preview too, and protect pre-existing files.
        const root = path.resolve(process.cwd(), 'public/document-assets')
        const file = path.resolve(root, pathname.slice('/document-assets/'.length))
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return sendJson(response, 404, { error: 'Documento no encontrado.' })
        const realRoot = fs.realpathSync(root)
        const realFile = fs.realpathSync(file)
        if (!realFile.startsWith(realRoot + path.sep) || !fs.statSync(realFile).isFile()) return sendJson(response, 404, { error: 'Documento no encontrado.' })
        response.setHeader('Cache-Control', 'private, no-store')
        const extension = path.extname(realFile).toLowerCase()
        if (['.html', '.htm'].includes(extension)) {
          response.setHeader('Content-Type', 'text/html; charset=utf-8')
          response.setHeader('Content-Security-Policy', documentCsp)
          return response.end(request.method === 'HEAD' ? undefined : sanitizeDocument(fs.readFileSync(realFile, 'utf8')))
        }
        const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2' }[extension] || 'application/octet-stream'
        response.setHeader('Content-Type', mime)
        response.setHeader('Content-Security-Policy', documentCsp)
        if (mime === 'application/octet-stream') response.setHeader('Content-Disposition', 'attachment')
        if (request.method === 'HEAD') return response.end()
        const stream = fs.createReadStream(realFile)
        stream.on('error', () => response.destroy())
        stream.pipe(response)
      })
      server.middlewares.use(async (request, response, next) => {
        const method = String(request.method || 'GET').toUpperCase()
        if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return next()
        const pathname = String(request.url || '').split('?')[0]
        if (!pathname.startsWith('/api/')) return next()
        if (['/api/auth/login', '/api/auth/logout'].includes(pathname)) return next()
        const actor = currentSessionUser(request)
        if (actor?.role !== 'administrador') return next()
        const endpointConfirmsPassword = (
          (pathname === '/api/pay/guias' && ['PUT', 'DELETE'].includes(method))
          || (pathname === '/api/pay/guia-url' && method === 'POST')
          || (pathname === '/api/pay/guia-archivo' && method === 'POST')
          || (pathname === '/api/documentos/importar-individual' && method === 'POST')
        )
        if (endpointConfirmsPassword) return next()
        let password = ''
        try { password = decodeURIComponent(String(request.headers['x-admin-password'] || '')) }
        catch { return sendJson(response, 400, { error: 'La contraseña de confirmación no es válida.' }) }
        if (!await verifyPassword(password, actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
        return next()
      })

      server.middlewares.use('/api/health', async (request, response, next) => {
        if (request.method !== 'GET') return next()
        return sendJson(response, 200, { status: 'ok' })
      })

      server.middlewares.use('/api/simulator-config', async (request, response, next) => {
        const actor = currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('wallet'))) return sendJson(response, 403, { error: 'Acceso denegado.' })
        if (request.method === 'GET') {
          try {
            const config = fs.existsSync(simulatorConfigFile)
              ? JSON.parse(fs.readFileSync(simulatorConfigFile, 'utf8'))
              : {}
            return sendJson(response, 200, config)
          } catch {
            return sendJson(response, 500, { error: 'No se pudo leer la configuración del simulador.' })
          }
        }
        if (request.method !== 'POST') return next()
        if (currentSessionUser(request)?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        let body = ''
        let tooLarge = false
        request.on('data', (chunk) => {
          if (body.length + chunk.length > 2 * 1024 * 1024) tooLarge = true
          else if (!tooLarge) body += chunk
        })
        request.on('end', () => {
          if (tooLarge) return sendJson(response, 413, { error: 'La configuración supera el tamaño permitido.' })
          try {
            const config = JSON.parse(body)
            if (!config || !Array.isArray(config.ios) || !Array.isArray(config.android)) return sendJson(response, 400, { error: 'La configuración debe incluir funciones de iOS y Android.' })
            fs.writeFileSync(simulatorConfigFile, JSON.stringify(config, null, 2))
            return sendJson(response, 200, { ok: true })
          } catch {
            return sendJson(response, 400, { error: 'No se pudo guardar la configuración del simulador.' })
          }
        })
      })

      server.middlewares.use('/api/config', async (request, response, next) => {
        if (request.method === 'GET') {
          const actor = currentSessionUser(request)
          if (!actor) return sendJson(response, 401, { error: 'Iniciá sesión para continuar.' })
          const stored = JSON.parse(fs.readFileSync(configFile, 'utf8'))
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
          const actor = currentSessionUser(request)
          if (actor?.role !== 'administrador') return sendJson(response, 403, { ok: false, error: 'Acceso denegado.' })
          let body = ''
          request.on('data', (chunk) => {
            body += chunk
          })
          request.on('end', () => {
            try {
              const config = JSON.parse(body)
              const previousConfig = JSON.parse(fs.readFileSync(configFile, 'utf8'))
              fs.writeFileSync(configFile, JSON.stringify(config, null, 2))
              recordWalletDocumentChanges(previousConfig, config, actor)
              response.setHeader('Content-Type', 'application/json')
              response.end(JSON.stringify({ ok: true }))
            } catch {
              response.statusCode = 400
              response.end(JSON.stringify({ ok: false }))
            }
          })
          return
        }

        next()
      })

      const canUsePay = (request) => {
        const user = currentSessionUser(request)
        return user && (user.role === 'administrador' || user.projects?.includes('pay'))
      }

      server.middlewares.use('/api/pay/caso-imagen', async (request, response, next) => {
        if (!['GET', 'POST'].includes(request.method)) return next()
        if (!canUsePay(request)) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        const mimeByExtension = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }
        if (request.method === 'GET') {
          const fileName = new URL(request.url, 'http://localhost').searchParams.get('file') || ''
          if (!/^[a-f0-9]{24}\.(png|jpg|webp|gif)$/.test(fileName)) return sendJson(response, 404, { error: 'Imagen no encontrada.' })
          const filePath = path.join(payCaseImagesDirectory, fileName)
          if (!fs.existsSync(filePath)) return sendJson(response, 404, { error: 'Imagen no encontrada.' })
          response.statusCode = 200
          response.setHeader('Content-Type', mimeByExtension[fileName.split('.').pop()])
          response.setHeader('Cache-Control', 'private, no-store')
          response.setHeader('X-Content-Type-Options', 'nosniff')
          fs.createReadStream(filePath).pipe(response)
          return
        }
        const mimeTypes = {
          'image/png': { extension: 'png', valid: (buffer) => buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
          'image/jpeg': { extension: 'jpg', valid: (buffer) => buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff },
          'image/webp': { extension: 'webp', valid: (buffer) => buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' },
          'image/gif': { extension: 'gif', valid: (buffer) => ['GIF87a', 'GIF89a'].includes(buffer.toString('ascii', 0, 6)) },
        }
        const imageType = mimeTypes[String(request.headers['content-type'] || '').split(';')[0].toLowerCase()]
        if (!imageType) return sendJson(response, 415, { error: 'Solo se permiten imágenes PNG, JPG, WEBP o GIF.' })
        const chunks = []
        let size = 0
        let tooLarge = false
        request.on('data', (chunk) => {
          size += chunk.length
          if (size > 12 * 1024 * 1024) { tooLarge = true; chunks.length = 0 }
          else if (!tooLarge) chunks.push(chunk)
        })
        request.on('end', () => {
          if (tooLarge) return sendJson(response, 413, { error: 'Cada imagen puede pesar hasta 12 MB.' })
          const image = Buffer.concat(chunks)
          if (!image.length || !imageType.valid(image)) return sendJson(response, 400, { error: 'El archivo recibido no es una imagen válida.' })
          const fileName = `${createHash('sha256').update(image).digest('hex').slice(0, 24)}.${imageType.extension}`
          fs.mkdirSync(payCaseImagesDirectory, { recursive: true })
          fs.writeFileSync(path.join(payCaseImagesDirectory, fileName), image)
          return sendJson(response, 201, { url: `/api/pay/caso-imagen?file=${fileName}`, name: fileName, size, type: mimeByExtension[imageType.extension] })
        })
      })

      server.middlewares.use('/api/pay/guia-url', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = currentSessionUser(request)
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

      server.middlewares.use('/api/pay/guia-archivo', async (request, response, next) => {
        const actor = currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('pay'))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (request.method === 'GET') {
          const fileName = String(request.url || '').split('?')[0].replace(/^\//, '')
          if (!/^[a-f0-9]{48}\.(pdf|docx?|txt|md|html?)$/.test(fileName)) return sendJson(response, 404, { error: 'Documento no encontrado.' })
          const directory = path.resolve(process.cwd(), 'data', 'pay-guide-documents')
          const filePath = path.resolve(directory, fileName)
          if (!filePath.startsWith(directory + path.sep) || !fs.existsSync(filePath)) return sendJson(response, 404, { error: 'Documento no encontrado.' })
          const extension = path.extname(fileName).toLowerCase()
          const mimeTypes = { '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.htm': 'text/plain; charset=utf-8', '.html': 'text/plain; charset=utf-8' }
          const requestedName = new URL(request.url, 'http://localhost').searchParams.get('name') || fileName
          response.setHeader('Content-Type', mimeTypes[extension] || 'application/octet-stream')
          const disposition = ['.pdf', '.txt', '.md'].includes(extension) ? 'inline' : 'attachment'
          response.setHeader('Content-Disposition', `${disposition}; filename="${path.basename(requestedName).replace(/[\r\n"\\]/g, '_').slice(0, 150)}"`)
          return fs.createReadStream(filePath).pipe(response)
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
        request.on('end', () => {
          if (tooLarge) return sendJson(response, 413, { error: 'El documento no puede superar los 20 MB.' })
          if (!size) return sendJson(response, 400, { error: 'El documento está vacío.' })
          const directory = path.resolve(process.cwd(), 'data', 'pay-guide-documents')
          fs.mkdirSync(directory, { recursive: true })
          const fileName = `${createHash('sha256').update(Buffer.concat(chunks)).digest('hex').slice(0, 48)}${extension}`
          fs.writeFileSync(path.join(directory, fileName), Buffer.concat(chunks))
          return sendJson(response, 200, { url: `/api/pay/guia-archivo/${fileName}?name=${encodeURIComponent(originalName)}`, name: originalName, size })
        })
      })

      server.middlewares.use('/api/pay/guias', async (request, response, next) => {
        if (!['GET', 'PUT', 'DELETE'].includes(request.method)) return next()
        const actor = currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('pay'))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (!fs.existsSync(payGuidesFile)) fs.writeFileSync(payGuidesFile, '[]')
        if (request.method === 'GET') return sendJson(response, 200, JSON.parse(fs.readFileSync(payGuidesFile, 'utf8')))
        if (actor.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede modificar las guías.' })
        try {
          if (request.method === 'DELETE') {
            const input = await readRequestBody(request)
            if (!input || typeof input.id !== 'string' || !input.id.trim() || input.id.length > 200) return sendJson(response, 400, { error: 'Indicá una guía válida para eliminar.' })
            if (!await verifyPassword(String(input.password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
            const guides = JSON.parse(fs.readFileSync(payGuidesFile, 'utf8'))
            const remaining = guides.filter((guide) => String(guide.id) !== input.id)
            if (remaining.length === guides.length) return sendJson(response, 404, { error: 'No se encontró la guía.' })
            fs.writeFileSync(payGuidesFile, JSON.stringify(remaining, null, 2))
            recordGuideChanges(guides, remaining, actor)
            return sendJson(response, 200, { ok: true })
          }
          const input = await readRequestBody(request)
          if (!await verifyPassword(String(input.password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
          const guides = input.guides
          if (!Array.isArray(guides) || guides.length > 500 || guides.some((guide) => !guide || typeof guide.id !== 'string' || typeof guide.title !== 'string' || !guide.title.trim() || guide.title.length > 200 || typeof guide.kind !== 'string' || typeof guide.description !== 'string' || guide.description.length > 5000 || !Array.isArray(guide.steps) || guide.steps.length > 100 || guide.steps.some((step) => typeof step !== 'string' || step.length > 2000) || typeof (guide.content || '') !== 'string' || (guide.content || '').length > 100000 || (guide.htmlDocument && (typeof guide.htmlDocument !== 'string' || Buffer.byteLength(guide.htmlDocument, 'utf8') > 50 * 1024 * 1024)) || (guide.sourceUrl && (typeof guide.sourceUrl !== 'string' || guide.sourceUrl.length > 4000 || !/^https:\/\//i.test(guide.sourceUrl))) || (guide.attachment && typeof guide.attachment.url !== 'string'))) return sendJson(response, 400, { error: 'Revisá los campos de las guías antes de guardar.' })
          const previousGuides = JSON.parse(fs.readFileSync(payGuidesFile, 'utf8'))
          fs.writeFileSync(payGuidesFile, JSON.stringify(guides, null, 2))
          recordGuideChanges(previousGuides, guides, actor)
          return sendJson(response, 200, { ok: true })
        } catch { return sendJson(response, 400, { error: 'No se pudieron guardar las guías.' }) }
      })

      server.middlewares.use('/api/portales', async (request, response, next) => {
        if (!['GET', 'PUT'].includes(request.method)) return next()
        const user = currentSessionUser(request)
        const allowedProjects = new Set(['wallet', 'pay', ...readCustomModuleIds()])
        if (!user || (user.role !== 'administrador' && !user.projects?.some((project) => allowedProjects.has(project)))) return sendJson(response, 403, { error: 'No tenés acceso a los portales.' })
        if (!fs.existsSync(portalsFile)) fs.writeFileSync(portalsFile, '[]')
        if (request.method === 'GET') {
          const portals = JSON.parse(fs.readFileSync(portalsFile, 'utf8'))
          return sendJson(response, 200, user.role === 'administrador' ? portals : portals.filter((portal) => user.projects?.includes(portal.project)))
        }
        if (user.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede modificar los portales.' })
        try {
          const portals = await readRequestBody(request)
          if (!Array.isArray(portals) || portals.some((portal) => !portal || typeof portal.id !== 'string' || typeof portal.name !== 'string' || typeof portal.url !== 'string' || !allowedProjects.has(portal.project) || !/^https?:\/\//i.test(portal.url))) return sendJson(response, 400, { error: 'Revisá los datos y la dirección de cada portal.' })
          fs.writeFileSync(portalsFile, JSON.stringify(portals, null, 2))
          return sendJson(response, 200, { ok: true })
        } catch { return sendJson(response, 400, { error: 'No se pudieron guardar los portales.' }) }
      })

      server.middlewares.use('/api/modulo', async (request, response, next) => {
        if (!['GET', 'PUT'].includes(request.method)) return next()
        const user = currentSessionUser(request)
        if (!user) return sendJson(response, 403, { error: 'Iniciá sesión para acceder al portal.' })
        const moduleId = new URL(request.url, 'http://localhost').searchParams.get('id') || ''
        if (!/^[a-zA-Z0-9-]{1,80}$/.test(moduleId)) return sendJson(response, 400, { error: 'El portal solicitado no es válido.' })
        try {
          const modules = fs.existsSync(modulesFile) ? JSON.parse(fs.readFileSync(modulesFile, 'utf8')) : []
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
          fs.writeFileSync(modulesFile, JSON.stringify(modules, null, 2))
          return sendJson(response, 200, updated)
        } catch { return sendJson(response, 400, { error: 'No se pudo guardar la configuración del portal.' }) }
      })

      server.middlewares.use('/api/modulos', async (request, response, next) => {
        if (!['GET', 'PUT'].includes(request.method)) return next()
        const user = currentSessionUser(request)
        if (!user) return sendJson(response, 403, { error: 'Iniciá sesión para ver los portales.' })
        if (!fs.existsSync(modulesFile)) fs.writeFileSync(modulesFile, '[]')
        if (request.method === 'GET') {
          try {
            const modules = JSON.parse(fs.readFileSync(modulesFile, 'utf8'))
            return sendJson(response, 200, user.role === 'administrador' ? modules : modules.filter((module) => user.projects?.includes(module.id)))
          }
          catch { return sendJson(response, 200, []) }
        }
        if (user.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede gestionar los portales.' })
        try {
          const modules = await readRequestBody(request)
          const valid = Array.isArray(modules) && modules.length <= 100 && modules.every((module) => module && typeof module.id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(module.id) && typeof module.name === 'string' && module.name.trim() && module.name.length <= 80 && typeof module.description === 'string' && module.description.length <= 240)
          if (!valid || new Set(modules.map((module) => module.id)).size !== modules.length) return sendJson(response, 400, { error: 'Revisá el nombre y la descripción del portal.' })
          fs.writeFileSync(modulesFile, JSON.stringify(modules, null, 2))
          return sendJson(response, 200, { ok: true, modules })
        } catch { return sendJson(response, 400, { error: 'No se pudieron guardar los portales.' }) }
      })

      server.middlewares.use('/api/pay/casinos', async (request, response, next) => {
        if (!['GET', 'PUT'].includes(request.method)) return next()
        if (!canUsePay(request)) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (!fs.existsSync(payCasinosFile)) fs.writeFileSync(payCasinosFile, '[]')
        if (request.method === 'GET') return sendJson(response, 200, JSON.parse(fs.readFileSync(payCasinosFile, 'utf8')))
        if (currentSessionUser(request)?.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede modificar casinos y métodos de pago.' })
        try {
          const casinos = await readRequestBody(request)
          if (!Array.isArray(casinos) || casinos.length > 500 || casinos.some((casino) => !casino || (typeof casino.id !== 'string' && typeof casino.id !== 'number') || typeof casino.name !== 'string' || !casino.name.trim() || casino.name.length > 200 || !['Activo', 'En revisión', 'Inactivo'].includes(casino.status) || (casino.currency != null && !PAY_CURRENCY_CODES.includes(casino.currency)) || !Array.isArray(casino.paymentMethods || []) || (casino.paymentMethods || []).length > 50 || (casino.paymentMethods || []).some((method) => typeof method !== 'string' || !method.trim() || method.length > 100))) return sendJson(response, 400, { error: 'Revisá los datos de casinos y métodos de pago.' })
          fs.writeFileSync(payCasinosFile, JSON.stringify(casinos, null, 2))
          return sendJson(response, 200, { ok: true })
        } catch {
          return sendJson(response, 400, { error: 'No se pudieron guardar los casinos.' })
        }
      })

      server.middlewares.use('/api/pay/reportes', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('pay'))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        try {
          const input = await readRequestBody(request)
          const textFields = ['account', 'analysis', 'manualReply']
          if (!input || typeof input !== 'object' || typeof input.casinoId !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.date || '') || textFields.some((field) => typeof (input[field] || '') !== 'string' || (input[field] || '').length > 20000) || !input.counts || Object.values(input.counts).some((value) => typeof value !== 'string' || (value && (!/^\d+$/.test(value) || Number(value) > 100000000)))) return sendJson(response, 400, { error: 'Revisá la fecha, los totales y el análisis antes de guardar.' })
          if (input.attachment && (typeof input.attachment.url !== 'string' || !input.attachment.url.startsWith(`/api/pay/documento/${input.casinoId}/`) || typeof input.attachment.name !== 'string')) return sendJson(response, 400, { error: 'El documento adjunto no es válido.' })
          const casinos = JSON.parse(fs.readFileSync(payCasinosFile, 'utf8'))
          const casino = casinos.find((item) => String(item.id) === input.casinoId && item.status === 'Activo')
          if (!casino) return sendJson(response, 404, { error: 'No se encontró un casino activo para guardar el reporte.' })
          const report = { id: randomBytes(16).toString('hex'), title: String(input.title || 'Reporte').slice(0, 200), date: input.date, account: String(input.account || ''), counts: input.counts, analysis: String(input.analysis || ''), manualReply: String(input.manualReply || ''), attachment: input.attachment || null, createdAt: new Date().toISOString(), author: String(actor.displayName || actor.name || actor.username || 'Equipo').slice(0, 120) }
          casino.reports = Array.isArray(casino.reports) ? casino.reports : []
          casino.reports.push(report)
          fs.writeFileSync(payCasinosFile, JSON.stringify(casinos, null, 2))
          return sendJson(response, 201, { report, casino })
        } catch { return sendJson(response, 400, { error: 'No se pudo guardar el reporte.' }) }
      })

      server.middlewares.use('/api/pay/casos-eliminados', async (request, response, next) => {
        const actor = currentSessionUser(request)
        if (!actor || actor.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede consultar los registros eliminados.' })
        if (request.method !== 'GET') return sendJson(response, 405, { error: 'El archivo de registros eliminados es de solo lectura.' })
        if (!fs.existsSync(deletedPayCasesFile)) fs.writeFileSync(deletedPayCasesFile, '[]')
        return sendJson(response, 200, JSON.parse(fs.readFileSync(deletedPayCasesFile, 'utf8')))
      })

      server.middlewares.use('/api/pay/casos-solicitudes', async (request, response, next) => {
        const actor = currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('pay'))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (request.method === 'GET') {
          const requests = fs.existsSync(payCaseChangeRequestsFile) ? JSON.parse(fs.readFileSync(payCaseChangeRequestsFile, 'utf8')) : []
          const visibleRequests = actor.role === 'administrador' ? requests : requests.filter((item) => item.requestedByUsername === actor.username && item.status === 'Pendiente')
          return sendJson(response, 200, visibleRequests.sort((a, b) => new Date(b.requestedAt) - new Date(a.requestedAt)))
        }
        if (request.method !== 'POST') return sendJson(response, 405, { error: 'Método no permitido.' })
        try {
          const input = await readRequestBody(request)
          if (actor.role === 'administrador' && input.requestMode !== 'agent') return sendJson(response, 403, { error: 'Para solicitar una modificación, cambiá al modo agente.' })
          const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
          if (!input.caseId || !reason || reason.length > 1000 || !input.changes || typeof input.changes !== 'object') return sendJson(response, 400, { error: 'Indicá el motivo y los cambios solicitados.' })
          const cases = JSON.parse(fs.readFileSync(payCasesFile, 'utf8'))
          const record = cases.find((item) => String(item.id) === String(input.caseId))
          if (!record || record.createdByUsername !== actor.username) return sendJson(response, 403, { error: 'Solo podés solicitar cambios para un caso que registraste.' })
          const pending = fs.existsSync(payCaseChangeRequestsFile) ? JSON.parse(fs.readFileSync(payCaseChangeRequestsFile, 'utf8')) : []
          if (pending.some((item) => item.caseId === record.id && item.status === 'Pendiente')) return sendJson(response, 409, { error: 'Este caso ya tiene una solicitud pendiente de revisión.' })
          const casinos = JSON.parse(fs.readFileSync(payCasinosFile, 'utf8'))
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
          fs.writeFileSync(payCaseChangeRequestsFile, JSON.stringify(pending, null, 2))
          return sendJson(response, 201, changeRequest)
        } catch { return sendJson(response, 400, { error: 'No se pudo guardar la solicitud de cambio.' }) }
      })

      server.middlewares.use('/api/admin/pay/casos-solicitudes-resolver', async (request, response, next) => {
        const actor = currentSessionUser(request)
        if (!actor || actor.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede revisar solicitudes.' })
        if (request.method !== 'POST') return sendJson(response, 405, { error: 'Método no permitido.' })
        try {
          const input = await readRequestBody(request)
          if (!['Aprobada', 'Rechazada'].includes(input.decision)) return sendJson(response, 400, { error: 'Elegí una decisión válida.' })
          if (input.decision === 'Aprobada' && !await verifyPassword(String(input.password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
          const requests = fs.existsSync(payCaseChangeRequestsFile) ? JSON.parse(fs.readFileSync(payCaseChangeRequestsFile, 'utf8')) : []
          const changeRequest = requests.find((item) => item.id === input.requestId && item.status === 'Pendiente')
          if (!changeRequest) return sendJson(response, 404, { error: 'La solicitud ya no está pendiente o no existe.' })
          if (input.decision === 'Aprobada') {
            const cases = JSON.parse(fs.readFileSync(payCasesFile, 'utf8'))
            const record = cases.find((item) => item.id === changeRequest.caseId)
            if (!record) return sendJson(response, 404, { error: 'El caso ya no está activo y no se puede modificar.' })
            Object.assign(record, changeRequest.changes, { modifiedAt: new Date().toISOString(), modifiedBy: String(actor.displayName || actor.name || actor.username) })
            fs.writeFileSync(payCasesFile, JSON.stringify(cases, null, 2))
          }
          changeRequest.status = input.decision
          changeRequest.reviewedAt = new Date().toISOString()
          changeRequest.reviewedBy = String(actor.displayName || actor.name || actor.username)
          fs.writeFileSync(payCaseChangeRequestsFile, JSON.stringify(requests, null, 2))
          return sendJson(response, 200, { ok: true, request: changeRequest })
        } catch { return sendJson(response, 400, { error: 'No se pudo resolver la solicitud.' }) }
      })

      server.middlewares.use('/api/pay/casos', async (request, response, next) => {
        if (!['GET', 'POST', 'DELETE'].includes(request.method)) return next()
        const actor = currentSessionUser(request)
        if (!actor || (actor.role !== 'administrador' && !actor.projects?.includes('pay'))) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (!fs.existsSync(payCasesFile)) fs.writeFileSync(payCasesFile, '[]')
        if (request.method === 'GET') {
          const cases = JSON.parse(fs.readFileSync(payCasesFile, 'utf8'))
          let changed = false
          const agents = readUsers().filter((item) => item.role === 'agente')
          for (const record of cases) {
            if (record.createdByUsername) continue
            const matches = agents.filter((user) => [user.displayName, user.name, user.username].filter(Boolean).some((name) => name === (record.agentName || record.author)))
            if (matches.length === 1) { record.createdByUsername = matches[0].username; changed = true }
          }
          if (changed) fs.writeFileSync(payCasesFile, JSON.stringify(cases, null, 2))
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
          const cases = JSON.parse(fs.readFileSync(payCasesFile, 'utf8'))
          const recordIndex = cases.findIndex((item) => String(item.id) === caseId)
          if (recordIndex < 0) return sendJson(response, 404, { error: 'No se encontró el registro.' })
          const [record] = cases.splice(recordIndex, 1)
          const deletedCases = fs.existsSync(deletedPayCasesFile) ? JSON.parse(fs.readFileSync(deletedPayCasesFile, 'utf8')) : []
          const changeRequests = fs.existsSync(payCaseChangeRequestsFile) ? JSON.parse(fs.readFileSync(payCaseChangeRequestsFile, 'utf8')) : []
          changeRequests.forEach((item) => { if (item.caseId === record.id && item.status === 'Pendiente') { item.status = 'Cancelada'; item.reviewedAt = new Date().toISOString(); item.reviewedBy = 'Sistema'; item.reviewNote = 'El caso fue eliminado mientras la solicitud estaba pendiente.' } })
          deletedCases.push({ ...record, deletedAt: new Date().toISOString(), deletedBy: String(actor.displayName || actor.name || actor.username || 'Administrador').trim(), deletedByUsername: actor.username, deletionReason: reason })
          fs.writeFileSync(deletedPayCasesFile, JSON.stringify(deletedCases, null, 2))
          fs.writeFileSync(payCasesFile, JSON.stringify(cases, null, 2))
          fs.writeFileSync(payCaseChangeRequestsFile, JSON.stringify(changeRequests, null, 2))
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
          if (!Array.isArray(attachments) || attachments.length > 5 || attachments.some((file) => !file || typeof file.name !== 'string' || file.name.length > 200 || typeof file.url !== 'string' || !/^\/api\/pay\/caso-imagen\?file=[a-f0-9]{24}\.(png|jpg|webp|gif)$/.test(file.url))) return sendJson(response, 400, { error: 'Los adjuntos no son válidos. Podés incluir hasta 5 imágenes cargadas.' })
          if (!['Normal', 'Manual'].includes(registrationType)) return sendJson(response, 400, { error: 'Elegí Registro normal o Registro manual.' })
          if (!['Depósito', 'Retiro'].includes(input.operation)) return sendJson(response, 400, { error: 'Elegí Depósito o Retiro como operación.' })
          if (!validAmount) {
            return sendJson(response, 400, { error: 'Ingresá un monto válido mayor que cero.' })
          }
          if (typeof input.playerId !== 'string' || !input.playerId.trim() || input.playerId.length > 120) return sendJson(response, 400, { error: 'Completá el ID de jugador (máximo 120 caracteres).' })
          if (typeof input.transactionId !== 'string' || !input.transactionId.trim() || input.transactionId.length > 160) return sendJson(response, 400, { error: 'Completá el ID de transacción (máximo 160 caracteres).' })
          if ((input.externalOrderId !== undefined && typeof input.externalOrderId !== 'string') || externalOrderId.length > 160 || (registrationType === 'Normal' && !externalOrderId)) return sendJson(response, 400, { error: registrationType === 'Normal' ? 'El ID de orden externa es obligatorio para un registro normal.' : 'El ID de orden externa no puede superar 160 caracteres.' })
          if (registrationType === 'Manual' && (!manualReason || manualReason.length > 1000)) return sendJson(response, 400, { error: 'El motivo del registro manual es obligatorio y admite hasta 1000 caracteres.' })
          const casinos = JSON.parse(fs.readFileSync(payCasinosFile, 'utf8'))
          const casino = casinos.find((item) => String(item.id) === String(input.casinoId) && item.status === 'Activo')
          if (!casino) return sendJson(response, 400, { error: 'Elegí un casino activo configurado por administración.' })
          const paymentMethod = (casino.paymentMethods || []).find((method) => method === input.paymentMethod)
          if (!paymentMethod) return sendJson(response, 400, { error: 'Elegí un método de pago habilitado para el casino.' })
          const currency = monedaSegunCasino(casino) || input.currency
          if (!PAY_CURRENCY_CODES.includes(currency)) return sendJson(response, 400, { error: 'Elegí una moneda válida.' })
          if ((montoUsaDecimales(currency) && Math.abs(input.amount * 100 - Math.round(input.amount * 100)) >= 1e-7) || (!montoUsaDecimales(currency) && !Number.isInteger(input.amount))) return sendJson(response, 400, { error: montoUsaDecimales(currency) ? `El monto en ${currency} admite hasta dos decimales.` : `El monto en ${currency} debe ser entero.` })
          if (!fs.existsSync(payCasesFile)) fs.writeFileSync(payCasesFile, '[]')
          const cases = JSON.parse(fs.readFileSync(payCasesFile, 'utf8'))
          const agentName = String(actor.displayName || actor.name || actor.username || 'Agente').trim()
          const record = { id: randomBytes(16).toString('hex'), casinoId: String(casino.id), casino: casino.name, paymentMethod, registrationType, manualReason: registrationType === 'Manual' ? manualReason : '', playerId: input.playerId.trim(), transactionId: input.transactionId.trim(), externalOrderId, attachments, amount: input.amount, currency, operation: input.operation, createdAt: new Date().toISOString(), createdByUsername: actor.username, agentName, author: agentName }
          cases.push(record)
          fs.writeFileSync(payCasesFile, JSON.stringify(cases, null, 2))
          return sendJson(response, 201, record)
        } catch { return sendJson(response, 400, { error: 'No se pudo guardar el caso.' }) }
      })


      server.middlewares.use('/api/pay/documento', async (request, response, next) => {
        if (!canUsePay(request)) return sendJson(response, 403, { error: 'No tenés acceso a Orbital Pay.' })
        if (request.method === 'GET') {
          const [, casinoId = '', fileName = ''] = String(request.url || '').split('?')[0].split('/')
          if (!/^[a-zA-Z0-9_-]{1,80}$/.test(casinoId) || !/^[a-f0-9]{24}\.(xlsx|xls|csv|pdf|doc|docx)$/.test(fileName)) return sendJson(response, 404, { error: 'Documento no encontrado.' })
          const filePath = path.resolve(process.cwd(), 'data', 'pay-documents', casinoId, fileName)
          if (!filePath.startsWith(path.resolve(process.cwd(), 'data', 'pay-documents') + path.sep) || !fs.existsSync(filePath)) return sendJson(response, 404, { error: 'Documento no encontrado.' })
          const requestedName = new URL(request.url, 'http://localhost').searchParams.get('name') || fileName
          const safeName = path.basename(requestedName).replace(/[\r\n"\\]/g, '_').slice(0, 150)
          response.setHeader('Content-Type', 'application/octet-stream')
          response.setHeader('Content-Disposition', `attachment; filename="${safeName}"`)
          return fs.createReadStream(filePath).pipe(response)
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
        request.on('end', () => {
          if (tooLarge) return sendJson(response, 413, { error: 'El archivo no puede superar los 25 MB.' })
          if (!size) return sendJson(response, 400, { error: 'El archivo está vacío.' })
          const file = Buffer.concat(chunks)
          const hash = createHash('sha256').update(file).digest('hex').slice(0, 24)
          const fileName = `${hash}${extension}`
          const directory = path.resolve(process.cwd(), 'data', 'pay-documents', casinoId)
          fs.mkdirSync(directory, { recursive: true })
          fs.writeFileSync(path.join(directory, fileName), file)
          return sendJson(response, 200, { url: `/api/pay/documento/${casinoId}/${fileName}?name=${encodeURIComponent(path.basename(originalName))}`, name: path.basename(originalName), size })
        })
      })

      server.middlewares.use('/api/documentos/imagen', async (request, response, next) => {
        if (request.method !== 'POST') {
          next()
          return
        }
        if (currentSessionUser(request)?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })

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
        request.on('end', () => {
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
          const imageDirectory = path.resolve(process.cwd(), 'public', 'document-assets', 'pegadas')
          fs.mkdirSync(imageDirectory, { recursive: true })
          fs.writeFileSync(path.join(imageDirectory, filename), image)
          response.setHeader('Content-Type', 'application/json')
          response.end(JSON.stringify({ url: `/document-assets/pegadas/${filename}` }))
        })
      })

      server.middlewares.use('/api/documentos/importar', async (request, response, next) => {
        if (request.method !== 'POST') {
          next()
          return
        }
        if (currentSessionUser(request)?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })

        try {
          const config = JSON.parse(fs.readFileSync(configFile, 'utf8'))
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

          limpiarCapturasSinReferencia(config)
          fs.writeFileSync(configFile, JSON.stringify(config, null, 2))
          recordWalletDocumentChanges(previousConfig, config, currentSessionUser(request))
          response.setHeader('Content-Type', 'application/json')
          response.end(JSON.stringify({ config, imported, failed }))
        } catch {
          response.statusCode = 500
          response.setHeader('Content-Type', 'application/json')
          response.end(JSON.stringify({ error: 'No se pudieron importar los documentos.' }))
        }
      })

      server.middlewares.use('/api/documentos/importar-individual', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = currentSessionUser(request)
        if (actor?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const chunks = []
          for await (const chunk of request) chunks.push(chunk)
          const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (!await verifyPassword(String(input.password || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña del administrador no es correcta.' })
          const storedConfig = JSON.parse(fs.readFileSync(configFile, 'utf8'))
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
            content = imported.content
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
          input.originalHtmlUrl = guardarHtmlImportado(category.target, title, content, Boolean(input.preserveHtml))
          const document = { icon: '📄', title, url: sourceUrl, content, ...(input.originalHtmlUrl ? { originalHtmlUrl: input.originalHtmlUrl } : {}) }
          category.documents = [...(category.documents || []), document]
          fs.writeFileSync(configFile, JSON.stringify(config, null, 2))
          recordWalletDocumentChanges(previousConfig, config, actor)
          response.setHeader('Content-Type', 'application/json')
          response.end(JSON.stringify({ config, category: category.title, document }))
        } catch (error) {
          sendJson(response, 400, { error: error.message || 'No se pudo importar el documento.' })
        }
      })

      server.middlewares.use('/api/documentos/guardar-html', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        if (currentSessionUser(request)?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const input = await readRequestBody(request)
          const categoryTarget = String(input.categoryTarget || '')
          const title = String(input.title || '').trim().slice(0, 200)
          const html = String(input.html || '')
          if (!categoryTarget || !title || !/<html\b/i.test(html)) return sendJson(response, 400, { error: 'El documento HTML no es válido.' })
          if (Buffer.byteLength(html, 'utf8') > 50 * 1024 * 1024) return sendJson(response, 413, { error: 'El documento no puede superar 50 MB.' })
          const originalHtmlUrl = guardarHtmlImportado(categoryTarget, title, html, Boolean(input.preserveHtml))
          return sendJson(response, 200, { originalHtmlUrl })
        } catch (error) {
          return sendJson(response, 400, { error: error.message || 'No se pudo preparar el documento.' })
        }
      })

      server.middlewares.use('/api/documentos/cargar-url', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        if (currentSessionUser(request)?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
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

      server.middlewares.use('/api/comunicados', async (request, response, next) => {
        if (request.method === 'GET') {
          response.setHeader('Content-Type', 'application/json')
          const actor = currentSessionUser(request)
          if (!actor) return sendJson(response, 401, { error: 'Iniciá sesión para continuar.' })
          const items = JSON.parse(fs.readFileSync(comunicadosFile, 'utf8'))
          response.end(JSON.stringify(actor.role === 'administrador' ? items : items.filter((item) => actor.projects?.includes(item.project || 'wallet'))))
          return
        }

        if (request.method === 'POST') {
          const actor = currentSessionUser(request)
          if (actor?.role !== 'administrador') return sendJson(response, 403, { ok: false, error: 'Acceso denegado.' })
          let body = ''
          request.on('data', (chunk) => {
            body += chunk
          })
          request.on('end', () => {
            try {
              const comunicados = JSON.parse(body)
              if (!Array.isArray(comunicados)) {
                throw new Error('Formato inválido')
              }

              const previousCommunications = JSON.parse(fs.readFileSync(comunicadosFile, 'utf8'))
              fs.writeFileSync(comunicadosFile, JSON.stringify(comunicados, null, 2))
              recordCommunicationChanges(previousCommunications, comunicados, actor)
              response.setHeader('Content-Type', 'application/json')
              response.end(JSON.stringify({ ok: true }))
            } catch {
              response.statusCode = 400
              response.end(JSON.stringify({ ok: false }))
            }
          })
          return
        }

        next()
      })

      server.middlewares.use('/api/notificaciones', async (request, response, next) => {
        if (!['GET', 'POST'].includes(request.method)) return next()
        const actor = currentSessionUser(request)
        if (!actor || actor.role !== 'agente') return sendJson(response, 403, { error: 'Las notificaciones están disponibles para agentes.' })
        const allowedProjects = new Set(actor.projects || [])
        const notifications = readNotifications()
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
          saveNotifications(notifications)
          return sendJson(response, 200, { ok: true })
        } catch { return sendJson(response, 400, { error: 'No se pudieron actualizar las notificaciones.' }) }
      })

      server.middlewares.use('/api/auth/session', async (request, response, next) => {
        if (request.method !== 'GET') return next()
        const user = currentSessionUser(request)
        if (!user) return sendJson(response, 401, { error: 'La sesión no está activa.' })
        return sendJson(response, 200, { user: safeUser(user) })
      })

      server.middlewares.use('/api/admin/users/session-history', async (request, response, next) => {
        if (request.method !== 'GET') return next()
        if (currentSessionUser(request)?.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede consultar el historial de sesiones.' })
        return sendJson(response, 200, readUserSessionHistory().sort((a, b) => new Date(b.loginAt) - new Date(a.loginAt)))
      })

      server.middlewares.use('/api/admin/users/login-attempts', async (request, response, next) => {
        if (request.method !== 'GET') return next()
        if (currentSessionUser(request)?.role !== 'administrador') return sendJson(response, 403, { error: 'Solo administración puede consultar los intentos de acceso.' })
        return sendJson(response, 200, readUserLoginAttempts().sort((a, b) => new Date(b.attemptedAt) - new Date(a.attemptedAt)))
      })

      server.middlewares.use('/api/auth/login', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        try {
          const { username, password } = await readRequestBody(request)
          if (typeof username !== 'string' || username.length > 120 || typeof password !== 'string' || password.length > 1024) return sendJson(response, 400, { error: 'Credenciales inválidas.' })
          const normalizedUsername = username.trim()
          const ipKey = `ip:${request.socket.remoteAddress}`
          const accountKey = `account:${normalizedUsername}`
          let users = readUsers()
          let user = users.find((item) => item.username === normalizedUsername)
          if (user && clearExpiredLockout(user)) fs.writeFileSync(usuariosFile, JSON.stringify(users, null, 2))
          const ipAllowed = allowLogin(ipKey, 60)
          if (!ipAllowed) {
            const blockedUntilMs = loginAttempts.get(ipKey)?.until || Date.now() + LOGIN_WINDOW
            const blockedUntil = new Date(blockedUntilMs).toISOString()
            recordFailedLogin({ username: normalizedUsername, result: 'Bloqueo temporal por exceso de intentos', blockType: 'temporal', blockedUntil })
            response.setHeader('Retry-After', String(Math.max(1, Math.ceil((blockedUntilMs - Date.now()) / 1000))))
            return sendJson(response, 429, { error: 'Demasiados intentos. Intentá nuevamente más tarde.' })
          }
          if (user?.locked || user?.blockedByAdmin) {
            const permanent = Boolean(user.permanentLock || user.blockedByAdmin)
            const blockedUntilMs = user.lockedUntil ? Date.parse(user.lockedUntil) : 0
            if (!permanent && blockedUntilMs > Date.now()) response.setHeader('Retry-After', String(Math.max(1, Math.ceil((blockedUntilMs - Date.now()) / 1000))))
            recordFailedLogin({ username: normalizedUsername, result: permanent ? 'Intento de acceso a cuenta bloqueada permanentemente' : 'Intento durante bloqueo temporal', blockType: permanent ? 'permanente' : 'temporal', blockedUntil: user.lockedUntil })
            return sendJson(response, 423, { error: permanent ? 'La cuenta está bloqueada permanentemente. Contactá a otro administrador para restablecer el acceso.' : `La cuenta está bloqueada temporalmente hasta ${new Date(user.lockedUntil).toLocaleString('es-PY', { timeZone: 'America/Asuncion' })}.` })
          }
          const accountAllowed = allowLogin(accountKey, 10)
          if (!accountAllowed) {
            const blockedUntilMs = loginAttempts.get(accountKey)?.until || Date.now() + LOGIN_WINDOW
            const blockedUntil = new Date(blockedUntilMs).toISOString()
            recordFailedLogin({ username: normalizedUsername, result: 'Bloqueo temporal por exceso de intentos', blockType: 'temporal', blockedUntil })
            response.setHeader('Retry-After', String(Math.max(1, Math.ceil((blockedUntilMs - Date.now()) / 1000))))
            return sendJson(response, 429, { error: 'Demasiados intentos. Intentá nuevamente más tarde.' })
          }
          if (activeLogins >= 4) return sendJson(response, 429, { error: 'Intentá nuevamente en unos segundos.' })
          const checkedHash = user?.passwordHash
          activeLogins++
          let valid
          try { valid = await verifyLoginPassword(password, user?.passwordHash) }
          finally { activeLogins-- }
          users = readUsers()
          user = users.find((item) => item.username === normalizedUsername)
          valid = valid && user?.passwordHash === checkedHash
          if (!user) {
            recordFailedLogin({ username: normalizedUsername, result: 'Credenciales incorrectas' })
            return sendJson(response, 401, { error: 'Usuario o contraseña incorrectos.' })
          }
          if (clearExpiredLockout(user)) fs.writeFileSync(usuariosFile, JSON.stringify(users, null, 2))
          if (user.locked || user.blockedByAdmin) {
            const permanent = Boolean(user.permanentLock || user.blockedByAdmin)
            const blockedUntilMs = user.lockedUntil ? Date.parse(user.lockedUntil) : 0
            if (!permanent && blockedUntilMs > Date.now()) response.setHeader('Retry-After', String(Math.max(1, Math.ceil((blockedUntilMs - Date.now()) / 1000))))
            return sendJson(response, 423, { error: permanent ? 'La cuenta está bloqueada permanentemente. Contactá a otro administrador para restablecer el acceso.' : 'La cuenta está bloqueada temporalmente. Intentá nuevamente cuando finalice el plazo.' })
          }
          if (!valid) {
            const lock = registerFailedPassword(user, users)
            if (lock.locked) {
              const permanent = lock.permanent
              if (lock.blockedUntil) response.setHeader('Retry-After', String(Math.max(1, Math.ceil((Date.parse(lock.blockedUntil) - Date.now()) / 1000))))
              return sendJson(response, 423, { error: permanent ? 'Cuenta bloqueada permanentemente tras reincidir en intentos fallidos. Contactá a otro administrador para restablecer el acceso.' : `Se alcanzaron 3 intentos fallidos. Cuenta bloqueada hasta ${new Date(lock.blockedUntil).toLocaleString('es-PY', { timeZone: 'America/Asuncion' })}.` })
            }
            return sendJson(response, 401, { error: 'Usuario o contraseña incorrectos.' })
          }

          user.failedAttempts = 0
          user.locked = false
          user.lockedUntil = null
          fs.writeFileSync(usuariosFile, JSON.stringify(users, null, 2))
          loginAttempts.delete(accountKey)
          issueSession(user, response, request)
          return sendJson(response, 200, { user: safeUser(user) })
        } catch {
          return sendJson(response, 400, { error: 'No se pudo procesar el inicio de sesión.' })
        }
      })

      server.middlewares.use('/api/auth/logout', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const token = request.headers.cookie?.match(/(?:^|;\s*)orbital_admin_session=([^;]+)/)?.[1]
        if (token) {
          closeUserSession(authSessions.get(token))
          authSessions.delete(token)
        }
        response.setHeader('Set-Cookie', 'orbital_admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0')
        return sendJson(response, 200, { ok: true })
      })

      server.middlewares.use('/api/auth/change-password', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = currentSessionUser(request)
        if (!actor) return sendJson(response, 401, { error: 'La sesión venció. Iniciá sesión nuevamente.' })
        try {
          const { password, currentPassword } = await readRequestBody(request)
          if (!actor.mustChangePassword && !await verifyPassword(String(currentPassword || ''), actor.passwordHash)) return sendJson(response, 401, { error: 'La contraseña actual no es correcta.' })
          if (typeof password !== 'string' || password.trim().length < 8) return sendJson(response, 400, { error: 'La contraseña debe tener al menos 8 caracteres.' })
          const users = readUsers()
          const user = users.find((item) => item.username === actor.username)
          user.passwordHash = hashPassword(password.trim())
          user.mustChangePassword = false
          user.failedAttempts = 0
          user.locked = false
          fs.writeFileSync(usuariosFile, JSON.stringify(users, null, 2))
          revokeUserSessions(user.username)
          issueSession(user, response, request)
          return sendJson(response, 200, { ok: true })
        } catch {
          return sendJson(response, 400, { error: 'No se pudo guardar la nueva contraseña.' })
        }
      })

      server.middlewares.use('/api/admin/users/reset-password', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = currentSessionUser(request)
        if (actor?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const { username, password } = await readRequestBody(request)
          if (typeof password !== 'string' || password.length < 12) return sendJson(response, 400, { error: 'La contraseña temporal debe tener al menos 12 caracteres.' })
          const users = readUsers()
          const user = users.find((item) => item.username === username)
          if (!user) return sendJson(response, 404, { error: 'No se encontró el usuario.' })
          user.passwordHash = hashPassword(password)
          user.failedAttempts = 0
          user.locked = false
          user.lockoutLevel = 0
          user.lockedUntil = null
          user.permanentLock = false
          user.blockedByAdmin = false
          user.mustChangePassword = true
          fs.writeFileSync(usuariosFile, JSON.stringify(users, null, 2))
          revokeUserSessions(user.username)
          return sendJson(response, 200, { ok: true, user: safeUser(user) })
        } catch {
          return sendJson(response, 400, { error: 'No se pudo restablecer la contraseña.' })
        }
      })

      server.middlewares.use('/api/admin/users/unlock', async (request, response, next) => {
        if (request.method !== 'POST') return next()
        const actor = currentSessionUser(request)
        if (actor?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const { username } = await readRequestBody(request)
          const users = readUsers()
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
          fs.writeFileSync(usuariosFile, JSON.stringify(users, null, 2))
          return sendJson(response, 200, { ok: true, user: safeUser(user) })
        } catch {
          return sendJson(response, 400, { error: 'No se pudo desbloquear el usuario.' })
        }
      })

      server.middlewares.use('/api/usuarios', async (request, response, next) => {
        if (!['GET', 'POST'].includes(request.method)) return next()
        const actor = currentSessionUser(request)
        if (request.method === 'GET') {
          if (!actor || actor.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
          const users = readUsers()
          let expired = false
          for (const user of users) if (clearExpiredLockout(user)) expired = true
          if (expired) fs.writeFileSync(usuariosFile, JSON.stringify(users, null, 2))
          return sendJson(response, 200, users.map(safeUser))
        }
        if (actor?.role !== 'administrador') return sendJson(response, 403, { error: 'Acceso denegado.' })
        try {
          const submittedUsers = await readRequestBody(request)
          const currentUsers = readUsers()
          const allowedProjects = new Set(['wallet', 'pay', ...readCustomModuleIds()])
          if (!Array.isArray(submittedUsers) || submittedUsers.some((user) =>
            typeof user.username !== 'string' || !['administrador', 'agente'].includes(user.role) ||
            (user.projects !== undefined && (!Array.isArray(user.projects) || user.projects.some((project) => !allowedProjects.has(project)) || (user.role === 'agente' && user.projects.length === 0)))
          )) throw new Error('Formato inválido')

          const updatedUsers = submittedUsers.map((user) => {
            const previous = currentUsers.find((item) => item.username === user.username)
            const nextUser = {
              ...(previous || {}),
              ...user,
              projects: Array.isArray(user.projects) ? [...new Set(user.projects)] : previous?.projects || ['wallet', 'pay'],
              failedAttempts: previous?.failedAttempts || 0,
              locked: previous?.locked || false,
              lockoutLevel: previous?.lockoutLevel || 0,
              lockedUntil: previous?.lockedUntil || null,
              permanentLock: previous?.permanentLock || previous?.blockedByAdmin || false,
              blockedByAdmin: previous?.blockedByAdmin || false,
            }
            if (typeof user.password === 'string' && user.password.length >= 8) {
              nextUser.passwordHash = hashPassword(user.password)
              nextUser.mustChangePassword = Boolean(user.mustChangePassword)
            }
            delete nextUser.password
            if (!previous && !nextUser.passwordHash) throw new Error('Falta contraseña para el nuevo usuario.')
            return nextUser
          })
          if (!updatedUsers.some((user) => user.role === 'administrador')) throw new Error('Debe quedar al menos un administrador.')
          for (const oldUser of currentUsers) {
            const updated = updatedUsers.find((item) => item.username === oldUser.username)
            if (!updated || oldUser.passwordHash !== updated.passwordHash || oldUser.role !== updated.role || JSON.stringify(oldUser.projects) !== JSON.stringify(updated.projects) || updated.blockedByAdmin || updated.locked) revokeUserSessions(oldUser.username)
          }
          fs.writeFileSync(usuariosFile, JSON.stringify(updatedUsers, null, 2))
          return sendJson(response, 200, { ok: true, users: updatedUsers.map(safeUser) })
        } catch {
          return sendJson(response, 400, { ok: false, error: 'No se pudieron guardar los usuarios.' })
        }
      })
    },
    // Keep API routes available in the single-instance Compose deployment and local build preview.
    configurePreviewServer(server) {
      comunicadosApi().configureServer(server)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [comunicadosApi(), react()],
  optimizeDeps: {
    include: ['exceljs'],
  },
  server: {
    host: '127.0.0.1',
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/**', '**/public/document-assets/**', '**/dist/**'] },
  },
})
