import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scryptSync } from 'node:crypto'
import { createServer, preview } from 'vite'
import { sanitizeDocument, isPublicAddress, validateImportUrl, createPublicLookup, readLimitedText } from '../server/security.js'

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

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

test('API and static protections work in development and production preview', async (t) => {
  const originalCwd = process.cwd()
  for (const mode of ['development', 'preview']) {
    await t.test(mode, async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbital-security-'))
      const write = (name, value) => { const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)) }
      const password = 'Security-fixture-password-123'
      const passwordHash = 'test-salt:' + scryptSync(password, 'test-salt', 64).toString('hex')
      write('data/usuarios.json', [
        { username: 'admin', role: 'administrador', projects: ['wallet', 'pay'], passwordHash },
        { username: 'agent', role: 'agente', projects: ['wallet'], mustChangePassword: true, passwordHash },
        { username: 'pay-only', role: 'agente', projects: ['pay'], passwordHash },
      ])
      write('data/usuarios-sesiones.json', [])
      write('data/site-config.json', { categories: [{ target: 'review', documents: [] }], faqContent: 'private-wallet', processes: [{ title: 'private-process' }], mainLogoUrl: '' })
      write('data/comunicados.json', [{ project: 'wallet', message: 'private-wallet' }, { project: 'pay', message: 'private-pay' }])
      write('public/document-assets/old.html', '<html><head><style>p{color:red}</style></head><body><script>alert(1)</script><p onclick="alert(1)">Document</p></body></html>')
      write('dist/index.html', '<html><body>Fixture</body></html>')
      write('dist/document-assets/old.html', '<script>unsafe-build-copy</script>')
      let server
      process.chdir(dir)
      try {
        const options = { root: dir, configFile: path.join(repo, 'vite.config.js'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, watch: null }, preview: { host: '127.0.0.1', port: 0 } }
        if (mode === 'development') { server = await createServer(options); await server.listen() }
        else server = await preview(options)
        const base = 'http://127.0.0.1:' + server.httpServer.address().port
        async function call(url, { cookie, body, method = body ? 'POST' : 'GET', headers = {} } = {}) {
          return fetch(base + url, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined })
        }
        async function login(username) { const response = await call('/api/auth/login', { body: { username, password } }); assert.equal(response.status, 200); assert.equal((await response.json()).user.sessionToken, undefined); return response.headers.get('set-cookie').split(';')[0] }
        for (const url of ['/data/usuarios.json', '/@fs/' + path.join(dir, 'data/usuarios.json'), '/public/document-assets/old.html', '/dist/document-assets/old.html']) assert.equal((await call(url)).status, 404, url)
        for (const url of ['/api/config', '/api/comunicados', '/document-assets/old.html']) assert.equal((await call(url)).status, 401, url)
        const adminCookie = await login('admin')
        const doc = await call('/document-assets/old.html', { cookie: adminCookie })
        assert.equal(doc.status, 200)
        assert.match(doc.headers.get('content-security-policy'), /script-src 'none'/)
        assert.doesNotMatch(await doc.text(), /<script|onclick/)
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
        const payCookie = await login('pay-only')
        const payConfig = await (await call('/api/config', { cookie: payCookie })).json()
        assert.deepEqual(payConfig.categories, [])
        assert.equal(payConfig.faqContent, '')
        assert.deepEqual((await (await call('/api/comunicados', { cookie: payCookie })).json()).map(x => x.project), ['pay'])
        for (const action of ['block', 'unlock']) {
          const result = await call('/api/admin/users/' + action, { cookie: adminCookie, headers: { 'x-admin-password': password }, body: { username: 'pay-only' } })
          assert.equal(result.status, 200)
        }
        assert.equal((await call('/api/auth/session', { cookie: payCookie })).status, 401)
        const agentCookie = await login('agent')
        assert.equal((await call('/api/config', { cookie: agentCookie })).status, 403)
        const changed = await call('/api/auth/change-password', { cookie: agentCookie, body: { password: 'New-fixture-password-456' } })
        assert.equal(changed.status, 200)
        const newCookie = changed.headers.get('set-cookie').split(';')[0]
        assert.equal((await call('/api/auth/session', { cookie: agentCookie })).status, 401)
        const session = await call('/api/auth/session', { cookie: newCookie })
        assert.equal(session.status, 200)
        assert.equal((await session.json()).user.sessionToken, undefined)
        assert.equal((await call('/api/auth/change-password', { cookie: newCookie, body: { password: 'Unauthorized-new-password' } })).status, 401)
        const reset = await call('/api/admin/users/reset-password', { cookie: adminCookie, headers: { 'x-admin-password': password }, body: { username: 'agent', password: 'Temporary-fixture-password-789' } })
        assert.equal(reset.status, 200)
        assert.equal((await call('/api/auth/session', { cookie: newCookie })).status, 401)
        for (let i = 0; i < 10; i++) assert.equal((await call('/api/auth/login', { body: { username: 'admin', password: 'wrong' } })).status, 401)
        assert.equal((await call('/api/auth/login', { body: { username: 'admin', password: 'wrong' } })).status, 429)
      } finally {
        if (server?.close) await server.close()
        else if (server) await new Promise(resolve => { server.httpServer.close(resolve); server.httpServer.closeAllConnections() })
        process.chdir(originalCwd)
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})
