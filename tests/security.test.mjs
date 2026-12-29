import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCipheriv, createHash, createHmac, randomBytes, scryptSync } from 'node:crypto'
import { JSDOM } from 'jsdom'
import { createServer, preview } from 'vite'
import { sanitizeDocument, isPublicAddress, validateImportUrl, createPublicLookup, readLimitedText } from '../server/security.js'
import { createClientIpResolver } from '../server/client-ip.js'
import { installAdminMutationConfirmation } from '../src/adminMutationConfirmation.js'

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const fixtureTotpSecret = 'JBSWY3DPEHPK3PXP'
const fixtureTotpKey = Buffer.alloc(32, 0x42)

function encryptFixtureTotpSecret(secret) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', fixtureTotpKey, iv)
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join(':')
}

function fixtureTotpCode(secret, timestamp = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0, value = 0
  const bytes = []
  for (const char of secret) {
    value = (value << 5) | alphabet.indexOf(char)
    bits += 5
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(timestamp / 30000)))
  const digest = createHmac('sha1', Buffer.from(bytes)).update(counter).digest()
  const offset = digest[digest.length - 1] & 15
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0')
}

test('login addresses are separated by client only behind the configured proxy', async () => {
  const resolve = createClientIpResolver('proxy', async (host, options) => {
    assert.equal(host, 'proxy')
    assert.deepEqual(options, { all: true })
    return [{ address: '172.18.0.2' }]
  })
  const request = (peer, forwarded) => ({
    socket: { remoteAddress: peer },
    headers: { 'x-orbital-client-ip': forwarded },
  })
  assert.equal(await resolve(request('::ffff:172.18.0.2', '192.0.2.8')), '192.0.2.8')
  assert.equal(await resolve(request('172.18.0.2', '2001:0db8::9')), '2001:db8::9')
  assert.equal(await resolve(request('172.18.0.3', '192.0.2.8')), '172.18.0.3')
  assert.equal(await resolve(request('172.18.0.2', '192.0.2.8, 192.0.2.9')), '172.18.0.2')
  assert.equal(await createClientIpResolver()(request('172.18.0.2', '192.0.2.8')), '172.18.0.2')
  const unavailable = createClientIpResolver('proxy', async () => { throw new Error('lookup failed') })
  assert.equal(await unavailable(request('172.18.0.2', '192.0.2.8')), '172.18.0.2')
})

test('documents retain formatting but remove active HTML', () => {
  const html = sanitizeDocument('<html><head><style>p{color:red}</style><meta http-equiv="refresh" content="0;url=https://example.com"></head><body><p onclick="alert(1)">Hola</p><script>alert(1)</script><iframe srcdoc="bad"></iframe><a href="javascript:alert(1)">link</a></body></html>')
  assert.match(html, /<style>p\{color:red\}<\/style>/)
  assert.match(html, /Hola/)
  assert.doesNotMatch(html, /<script|onclick|javascript:|<iframe|http-equiv/)
})

test('SSRF rejects local, mapped, reserved addresses and unsafe URLs', async () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '192.168.1.1', '::1', '::ffff:7f00:1', 'fc00::1', '64:ff9b::7f00:1', '2002:7f00:1::']) assert.equal(isPublicAddress(ip), false, ip)
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.equal(isPublicAddress(ip), true, ip)
  for (const url of ['http://example.com', 'https://127.0.0.1', 'https://[::ffff:7f00:1]', 'https://user:password@example.com', 'https://example.com:8443']) await assert.rejects(validateImportUrl(url))
  let calls = 0
  const lookup = createPublicLookup(async () => { calls++; return [{ address: calls === 1 ? '8.8.8.8' : '127.0.0.1', family: 4 }] })
  const resolve = () => new Promise((accept, reject) => lookup('example.com', { all: true }, (error, addresses) => error ? reject(error) : accept(addresses)))
  assert.deepEqual(await resolve(), [{ address: '8.8.8.8', family: 4 }])
  await assert.rejects(resolve())
  await assert.rejects(validateImportUrl('https://example.com', async () => [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }]))
})

test('download size limit applies even without Content-Length', async () => {
  await assert.rejects(readLimitedText(new Response('123456'), 5))
})

test('required admin password change uses the self-service endpoint without a second admin prompt', async () => {
  const dom = new JSDOM('', { url: 'https://orbital.example.test/' })
  const originalWindow = globalThis.window
  const originalLocalStorage = globalThis.localStorage
  let requestHeaders
  dom.window.localStorage.setItem('orbital-wallet-admin-session-role', 'administrador')
  dom.window.fetch = async (_input, init) => {
    requestHeaders = new Headers(init.headers)
    return new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  globalThis.window = dom.window
  globalThis.localStorage = dom.window.localStorage
  try {
    const uninstall = installAdminMutationConfirmation()
    const response = await dom.window.fetch('/api/auth/change-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'First-login-password-123' }),
    })
    uninstall()
    assert.equal(response.status, 200)
    assert.equal(requestHeaders.has('X-Admin-Password'), false)
  } finally {
    globalThis.window = originalWindow
    globalThis.localStorage = originalLocalStorage
    dom.window.close()
  }
})

test('API and static protections work in development and production preview', async (t) => {
  const originalCwd = process.cwd()
  for (const mode of ['development', 'preview']) {
    await t.test(mode, async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbital-security-'))
      const write = (name, value) => { const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)) }
      const password = 'Security-fixture-password-123'
      const passwordHash = 'test-salt:' + scryptSync(password, 'test-salt', 64).toString('hex')
      const onboarded = (user) => ({ ...user, email: `${user.username.toLowerCase().replace(/\s/g, '.') }@example.test`, totpSecret: encryptFixtureTotpSecret(fixtureTotpSecret) })
      write('data/usuarios.json', [
        onboarded({ username: 'admin', role: 'administrador', projects: ['wallet', 'pay'], passwordHash }),
        onboarded({ username: 'admin-lock', role: 'administrador', projects: ['wallet', 'pay'], passwordHash }),
        onboarded({ username: 'agent', role: 'agente', projects: ['wallet'], mustChangePassword: true, passwordHash }),
        onboarded({ username: 'agent-lock', role: 'agente', projects: ['wallet'], passwordHash }),
        onboarded({ username: 'unassigned-agent', role: 'agente', projects: [], passwordHash }),
        onboarded({ username: 'pay-only', role: 'agente', projects: ['pay'], passwordHash }),
        onboarded({ username: 'sira-agent', role: 'agente', projects: ['wallet'], passwordHash }),
        { username: 'pending-agent', role: 'agente', projects: ['pay'], passwordHash },
      ])
      write('data/modulos.json', [{ id: 'sira-pay', name: 'SiraPay', description: 'SiraPay' }])
      write('data/portales.json', [])
      write('data/pay-casinos.json', [{ id: 'casino-pay-1', name: 'Casino de prueba', status: 'Activo', currency: 'PYG', paymentMethods: ['BNF'] }])
      write('data/pay-incidents.json', [])
      write('data/usuarios-sesiones.json', [])
      write('data/site-config.json', { categories: [{ target: 'review', documents: [] }], faqContent: 'private-wallet', processes: [{ title: 'private-process' }], mainLogoUrl: '' })
      write('data/comunicados.json', [{ project: 'wallet', message: 'private-wallet' }, { project: 'pay', message: 'private-pay' }])
      write('public/document-assets/old.html', '<html><head><style>p{color:red}</style></head><body><script>alert(1)</script><p onclick="alert(1)">Document</p></body></html>')
      const shellScript = 'document.documentElement.dataset.theme = "dark";'
      const studioScript = 'document.documentElement.dataset.studio = "ready";'
      write('dist/index.html', `<html><body>Fixture<script>${shellScript}</script></body></html>`)
      write('dist/orbital-studio.html', `<html><body>Studio<script>${studioScript}</script></body></html>`)
      write('public/orbital-studio.html', `<html><body>Studio<script>${studioScript}</script></body></html>`)
      write('dist/document-assets/old.html', '<script>unsafe-build-copy</script>')
      const capture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO1sAAAAASUVORK5CYII=', 'base64')
      const captureName = '123456789abcdef012345678.png'
      const captureUrl = '/api/pay/caso-imagen?file=' + captureName
      write('data/pay-casos-imagenes/' + captureName, capture)
      let server
      const previousTotpKey = process.env.ORBITAL_TOTP_ENCRYPTION_KEY
      process.env.ORBITAL_TOTP_ENCRYPTION_KEY = fixtureTotpKey.toString('hex')
      process.chdir(dir)
      try {
        const options = { root: dir, configFile: path.join(repo, 'vite.config.js'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, watch: null }, preview: { host: '127.0.0.1', port: 0 } }
        if (mode === 'development') { server = await createServer(options); await server.listen() }
        else server = await preview(options)
        const base = 'http://127.0.0.1:' + server.httpServer.address().port
        async function call(url, { cookie, body, method = body ? 'POST' : 'GET', headers = {} } = {}) {
          return fetch(base + url, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined })
        }
        async function login(username) { const response = await call('/api/auth/login', { body: { username, password, otp: fixtureTotpCode(fixtureTotpSecret) } }); assert.equal(response.status, 200); assert.equal((await response.json()).user.sessionToken, undefined); return response.headers.get('set-cookie').split(';')[0] }
        if (mode === 'preview') {
          const hash = (code) => "'sha256-" + createHash('sha256').update(code).digest('base64') + "'"
          const home = (await call('/')).headers.get('content-security-policy')
          const admin = (await call('/admin/studio')).headers.get('content-security-policy')
          assert.ok(home.includes(hash(shellScript)))
          assert.equal(admin, home)
          assert.match(home, /script-src-attr 'none'/)
          assert.doesNotMatch(home, /script-src [^;]*'unsafe-inline'/)
        }
        for (const url of ['/data/usuarios.json', '/@fs/' + path.join(dir, 'data/usuarios.json'), '/public/document-assets/old.html', '/dist/document-assets/old.html']) assert.equal((await call(url)).status, 404, url)
        for (const url of ['/api/config', '/api/comunicados', '/document-assets/old.html']) assert.equal((await call(url)).status, 401, url)
        const anonymousStudio = await fetch(base + '/orbital-studio.html', { redirect: 'manual' })
        assert.equal(anonymousStudio.status, 302)
        assert.equal(anonymousStudio.headers.get('location'), '/admin')
        const adminCookie = await login('admin')
        assert.equal((await call('/api/pay/incidentes')).status, 403)
        const walletOnlyCookie = await login('agent')
        assert.equal((await call('/api/pay/incidentes', { cookie: walletOnlyCookie })).status, 403)
        const incidentPayCookie = await login('pay-only')
        const payIncidentList = await call('/api/pay/incidentes', { cookie: incidentPayCookie })
        assert.equal(payIncidentList.status, 200)
        assert.deepEqual(await payIncidentList.json(), [])
        const incidentResponse = await call('/api/pay/incidentes', { cookie: incidentPayCookie, body: {
          incidentDate: '2026-12-28', incidentTime: '10:15', casinoId: 'casino-pay-1', paymentMethod: 'BNF',
          operation: 'Depósito', type: 'Depósito no acreditado', severity: 'Alta', playerIds: 'player-1, player-2', assignedAdmin: 'Admin de guardia',
          transactionId: 'tx-1', amount: 100, description: 'El depósito no se acreditó.', attachments: [{ name: 'captura.png', type: 'image/png', url: '/api/pay/caso-imagen?file=0123456789abcdef01234567.png' }],
        } })
        assert.equal(incidentResponse.status, 201)
        const incidentRecord = await incidentResponse.json()
        assert.equal(incidentRecord.casino, 'Casino de prueba')
        assert.equal(incidentRecord.paymentMethod, 'BNF')
        assert.equal(incidentRecord.currency, 'PYG')
        assert.equal(incidentRecord.status, 'Abierto')
        assert.equal(incidentRecord.operation, 'Depósito')
        assert.equal(incidentRecord.assignedAdmin, 'Admin de guardia')
        assert.equal(incidentRecord.playerIds, 'player-1, player-2')
        assert.equal(incidentRecord.attachments.length, 1)
        assert.ok(incidentRecord.reportedAt)
        assert.equal((await call('/api/pay/incidentes', { cookie: incidentPayCookie, body: { incidentDate: '2026-12-28', incidentTime: '11:00', casinoId: 'casino-pay-1', paymentMethod: 'Personal Pay', operation: 'Depósito', type: 'Depósito no acreditado', severity: 'Media', description: 'Método no habilitado.' } })).status, 400)
        assert.equal((await call('/api/pay/incidentes', { cookie: incidentPayCookie, method: 'PUT', body: { id: incidentRecord.id, status: 'Resuelto', resolution: 'Ajuste confirmado.' } })).status, 403)
        assert.equal((await call('/api/pay/incidentes', { cookie: adminCookie, method: 'PUT', headers: { 'x-admin-password': password }, body: { id: incidentRecord.id, status: 'Resuelto', resolution: '' } })).status, 400)
        const resolvedIncident = await call('/api/pay/incidentes', { cookie: adminCookie, method: 'PUT', headers: { 'x-admin-password': password }, body: { id: incidentRecord.id, status: 'Resuelto', resolution: 'Ajuste confirmado.' } })
        assert.equal(resolvedIncident.status, 200)
        const resolvedRecord = await resolvedIncident.json()
        assert.equal(resolvedRecord.status, 'Resuelto')
        assert.equal(resolvedRecord.updatedBy, 'admin')
        assert.equal(resolvedRecord.statusHistory.at(-1).comment, 'Ajuste confirmado.')
        assert.equal(resolvedRecord.statusHistory.at(-1).updatedBy, 'admin')
        const reopenedIncident = await call('/api/pay/incidentes', { cookie: adminCookie, method: 'PUT', headers: { 'x-admin-password': password }, body: { id: incidentRecord.id, status: 'En análisis', resolution: 'Seguimos verificando el ajuste.' } })
        assert.equal(reopenedIncident.status, 200)
        const reopenedRecord = await reopenedIncident.json()
        assert.equal(reopenedRecord.statusHistory.length, 2)
        assert.equal(reopenedRecord.statusHistory.at(-1).comment, 'Seguimos verificando el ajuste.')
        assert.equal(reopenedRecord.statusHistory.at(-1).updatedBy, 'admin')
        const adminStudio = await call('/orbital-studio.html', { cookie: adminCookie })
        assert.equal(adminStudio.status, 200)
        assert.match(await adminStudio.text(), /Studio/)
        assert.equal(adminStudio.headers.get('cache-control'), 'private, no-store')
        if (mode === 'preview') {
          const hash = (code) => "'sha256-" + createHash('sha256').update(code).digest('base64') + "'"
          const studio = adminStudio.headers.get('content-security-policy')
          assert.ok(studio.includes(hash(studioScript)))
          assert.match(studio, /script-src[^;]*https:\/\/cdn\.jsdelivr\.net/)
          assert.match(studio, /script-src-attr 'none'/)
          assert.doesNotMatch(studio, /script-src [^;]*'unsafe-inline'/)
        }
        assert.equal((await call('/api/auth/change-password', { cookie: adminCookie, body: { password: 'Unverified-admin-password-123' } })).status, 401)
        const addedModule = await call('/api/modulos', { cookie: adminCookie, method: 'PUT', headers: { 'x-admin-password': password }, body: [
          { id: 'sira-pay', name: 'SiraPay', description: 'SiraPay' },
          { id: 'portal-nuevo', name: 'Portal nuevo', description: 'Portal de prueba' },
        ] })
        assert.equal(addedModule.status, 200)
        const savedPermissions = await call('/api/usuarios', { cookie: adminCookie, method: 'POST', headers: { 'x-admin-password': password }, body: [
          { username: 'admin', role: 'administrador', projects: ['wallet', 'pay'] },
          { username: 'admin-lock', role: 'administrador', projects: ['wallet', 'pay'] },
          { username: 'agent', role: 'agente', projects: ['wallet'] },
          { username: 'agent-lock', role: 'agente', projects: ['wallet'] },
          { username: 'unassigned-agent', role: 'agente', projects: [] },
          { username: 'pay-only', role: 'agente', projects: ['pay'] },
          { username: 'sira-agent', role: 'agente', projects: ['sira-pay', 'portal-nuevo'] },
          { username: 'pending-agent', role: 'agente', projects: ['pay'] },
        ] })
        assert.equal(savedPermissions.status, 200)
        const pendingLogin = await call('/api/auth/login', { body: { username: 'pending-agent', password } })
        assert.equal(pendingLogin.status, 200)
        const pendingUser = (await pendingLogin.json()).user
        assert.equal(pendingUser.mustSetEmail, true)
        assert.equal(pendingUser.totpEnabled, false)
        const pendingCookie = pendingLogin.headers.get('set-cookie').split(';')[0]
        assert.equal((await call('/api/modulos', { cookie: pendingCookie })).status, 403)
        const unassignedCookie = await login('unassigned-agent')
        assert.deepEqual(await (await call('/api/modulos', { cookie: unassignedCookie })).json(), [])
        const unassignedConfig = await call('/api/config', { cookie: unassignedCookie })
        assert.equal(unassignedConfig.status, 200)
        const filteredConfig = await unassignedConfig.json()
        assert.deepEqual(filteredConfig.categories, [])
        assert.deepEqual(filteredConfig.processes, [])
        const associatedEmail = await call('/api/auth/profile-email', { cookie: pendingCookie, body: { email: 'pending@example.test', password } })
        assert.equal(associatedEmail.status, 200)
        assert.equal((await associatedEmail.json()).user.mustSetEmail, false)
        assert.equal((await call('/api/modulos', { cookie: pendingCookie })).status, 403)
        const setupResponse = await call('/api/auth/totp/setup', { cookie: pendingCookie })
        assert.equal(setupResponse.status, 200)
        const setup = await setupResponse.json()
        const activatedTotp = await call('/api/auth/totp/setup', { cookie: pendingCookie, body: { code: fixtureTotpCode(setup.secret) } })
        assert.equal(activatedTotp.status, 200)
        assert.equal((await activatedTotp.json()).enabled, true)
        assert.equal((await call('/api/auth/session', { cookie: pendingCookie })).status, 401)
        const siraCookie = await login('sira-agent')
        assert.deepEqual((await (await call('/api/modulos', { cookie: siraCookie })).json()).map((module) => module.id), ['sira-pay', 'portal-nuevo'])
        const savedPortals = await call('/api/portales', { cookie: adminCookie, method: 'PUT', headers: { 'x-admin-password': password }, body: [
          { id: 'wallet-link', name: 'Wallet', url: 'https://wallet.example', project: 'wallet' },
          { id: 'sira-link', name: 'SiraPay', url: 'https://sira.example', project: 'sira-pay' },
          { id: 'new-link', name: 'Portal nuevo', url: 'https://nuevo.example', project: 'portal-nuevo' },
        ] })
        assert.equal(savedPortals.status, 200)
        assert.deepEqual((await (await call('/api/portales', { cookie: siraCookie })).json()).map((portal) => portal.id), ['sira-link', 'new-link'])
        const doc = await call('/document-assets/old.html', { cookie: adminCookie })
        assert.equal(doc.status, 200)
        assert.match(doc.headers.get('content-security-policy'), /script-src 'none'/)
        assert.doesNotMatch(await doc.text(), /<script|onclick/)
        const imageUpload = (cookie, headers = {}) => fetch(base + '/api/documentos/imagen', {
          method: 'POST',
          headers: { 'Content-Type': 'image/png', ...(cookie ? { Cookie: cookie } : {}), ...headers },
          body: Buffer.from('not-a-real-png'),
        })
        assert.equal((await imageUpload()).status, 403)
        const agentCookie = walletOnlyCookie
        assert.equal((await call('/orbital-studio.html', { cookie: agentCookie })).status, 403)
        assert.equal((await imageUpload(agentCookie)).status, 403)
        assert.equal((await call('/document-assets/old.html', { cookie: agentCookie })).status, 403)
        assert.equal((await call('/document-assets/old.html', { cookie: agentCookie, method: 'HEAD' })).status, 403)
        assert.equal((await call(captureUrl)).status, 401)
        assert.equal((await call(captureUrl, { cookie: agentCookie })).status, 403)
        assert.equal((await imageUpload(adminCookie)).status, 401)
        assert.equal((await imageUpload(adminCookie, { 'x-admin-password': password, 'Content-Type': 'text/plain' })).status, 415)
        assert.equal((await imageUpload(adminCookie, { 'x-admin-password': password })).status, 400)
        const saved = await call('/api/documentos/guardar-html', { cookie: adminCookie, headers: { 'x-admin-password': password }, body: { categoryTarget: 'review', title: 'New', html: '<html><script>bad()</script><p>New document</p></html>', preserveHtml: true } })
        assert.equal(saved.status, 200)
        const { originalHtmlUrl } = await saved.json()
        assert.equal((await call(originalHtmlUrl)).status, 401)
        const newDoc = await call(originalHtmlUrl, { cookie: adminCookie })
        assert.equal(newDoc.status, 200)
        assert.doesNotMatch(await newDoc.text(), /<script/)
        assert.equal((await call('/api/auth/login', { body: { username: 'huge', password: 'x'.repeat(9000) } })).status, 413)
        const streamed = await fetch(base + '/api/auth/login', { method: 'POST', duplex: 'half', body: new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('x'.repeat(9000))); controller.close() } }) })
        assert.equal(streamed.status, 413)
        assert.equal((await call('/api/auth/login', { body: { username: 'admin', password }, headers: { Origin: 'https://evil.example' } })).status, 403)
        const payCookie = incidentPayCookie
        assert.equal((await call('/document-assets/old.html', { cookie: payCookie })).status, 200)
        const payUpload = await fetch(base + '/api/pay/caso-imagen', {
          method: 'POST', headers: { Cookie: payCookie, 'Content-Type': 'image/png' }, body: capture,
        })
        assert.equal(payUpload.status, 201)
        assert.deepEqual((await (await call('/api/modulos', { cookie: payCookie })).json()).map((module) => module.id), [])
        const payConfig = await (await call('/api/config', { cookie: payCookie })).json()
        assert.deepEqual(payConfig.categories, [])
        assert.equal(payConfig.faqContent, '')
        assert.deepEqual((await (await call('/api/comunicados', { cookie: payCookie })).json()).map(x => x.project), ['pay'])
        const loginFailures = async (username, expectedLevel, expectedStatus) => {
          const outcomes = []
          for (let index = 0; index < 3; index++) outcomes.push(await call('/api/auth/login', { body: { username, password: 'wrong-password' } }))
          const stored = JSON.parse(fs.readFileSync(path.join(dir, 'data/usuarios.json'), 'utf8'))
          const lockedUser = stored.find((user) => user.username === username)
          assert.deepEqual(outcomes.map((response) => response.status), [401, 401, 423], JSON.stringify(lockedUser))
          assert.equal(lockedUser.locked, true)
          assert.equal(lockedUser.lockoutLevel, expectedLevel)
          if (expectedStatus === 'permanente') {
            assert.equal(lockedUser.permanentLock, true)
            assert.equal(lockedUser.lockedUntil, null)
          } else {
            assert.equal(lockedUser.permanentLock, false)
            const duration = Date.parse(lockedUser.lockedUntil) - Date.now()
            assert.ok(duration > 0 && duration <= expectedStatus + 1000)
          }
        }
        await loginFailures('agent-lock', 1, 5 * 60 * 1000)
        await loginFailures('admin-lock', 1, 5 * 60 * 1000)
        let storedUsers = JSON.parse(fs.readFileSync(path.join(dir, 'data/usuarios.json'), 'utf8'))
        storedUsers = storedUsers.map((user) => user.username === 'admin-lock' ? { ...user, lockedUntil: new Date(Date.now() - 1000).toISOString() } : user)
        fs.writeFileSync(path.join(dir, 'data/usuarios.json'), JSON.stringify(storedUsers, null, 2))
        await loginFailures('admin-lock', 2, 10 * 60 * 1000)
        storedUsers = JSON.parse(fs.readFileSync(path.join(dir, 'data/usuarios.json'), 'utf8'))
        storedUsers = storedUsers.map((user) => user.username === 'admin-lock' ? { ...user, lockedUntil: new Date(Date.now() - 1000).toISOString() } : user)
        fs.writeFileSync(path.join(dir, 'data/usuarios.json'), JSON.stringify(storedUsers, null, 2))
        await loginFailures('admin-lock', 3, 'permanente')
        const restoredAdmin = await call('/api/admin/users/unlock', { cookie: adminCookie, headers: { 'x-admin-password': password }, body: { username: 'admin-lock' } })
        assert.equal(restoredAdmin.status, 200)
        assert.equal((await (await call('/api/auth/login', { body: { username: 'admin-lock', password, otp: fixtureTotpCode(fixtureTotpSecret) } })).json()).user.role, 'administrador')
        assert.equal((await call('/api/auth/session', { cookie: payCookie })).status, 200)
        assert.equal((await call('/api/config', { cookie: agentCookie })).status, 403)
        const changed = await call('/api/auth/change-password', { cookie: agentCookie, body: { password: 'New-fixture-password-456' } })
        assert.equal(changed.status, 200)
        const newCookie = changed.headers.get('set-cookie').split(';')[0]
        assert.equal((await call('/document-assets/old.html', { cookie: newCookie })).status, 200)
        assert.equal((await call('/document-assets/old.html', { cookie: newCookie, method: 'HEAD' })).status, 200)
        const sharedImage = await call(captureUrl, { cookie: newCookie })
        assert.equal(sharedImage.status, 200)
        assert.deepEqual(Buffer.from(await sharedImage.arrayBuffer()), capture)
        assert.equal((await call('/api/pay/caso-imagen', { cookie: newCookie, method: 'POST' })).status, 403)
        assert.equal((await call('/api/auth/session', { cookie: agentCookie })).status, 401)
        const session = await call('/api/auth/session', { cookie: newCookie })
        assert.equal(session.status, 200)
        assert.equal((await session.json()).user.sessionToken, undefined)
        assert.equal((await call('/api/auth/change-password', { cookie: newCookie, body: { password: 'Unauthorized-new-password' } })).status, 401)
        const reset = await call('/api/admin/users/reset-password', { cookie: adminCookie, headers: { 'x-admin-password': password }, body: { username: 'agent', password: 'Temporary-fixture-password-789' } })
        assert.equal(reset.status, 200)
        assert.equal((await call('/api/auth/session', { cookie: newCookie })).status, 401)
        for (let i = 0; i < 10; i++) assert.equal((await call('/api/auth/login', { body: { username: 'unknown-rate-limit', password: 'wrong' } })).status, 401)
        assert.equal((await call('/api/auth/login', { body: { username: 'unknown-rate-limit', password: 'wrong' } })).status, 429)
      } finally {
        if (server?.close) await server.close()
        else if (server) await new Promise(resolve => { server.httpServer.close(resolve); server.httpServer.closeAllConnections() })
        process.chdir(originalCwd)
        if (previousTotpKey === undefined) delete process.env.ORBITAL_TOTP_ENCRYPTION_KEY
        else process.env.ORBITAL_TOTP_ENCRYPTION_KEY = previousTotpKey
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})
