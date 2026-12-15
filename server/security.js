import { BlockList, isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import { randomUUID } from 'node:crypto'
import { Agent, fetch } from 'undici'
import createDOMPurify from 'dompurify'
import { JSDOM } from 'jsdom'
import postcss from 'postcss'

const purify = createDOMPurify(new JSDOM('').window)
export function sanitizeDocument(html) {
  return '<!doctype html>\n' + purify.sanitize(String(html || ''), {
    WHOLE_DOCUMENT: true,
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'base', 'meta', 'link'],
    FORBID_ATTR: ['srcdoc', 'action', 'formaction'],
  })
}

export function sanitizeDocumentPreservingSrcdoc(html) {
  const page = new JSDOM(String(html || '')).window.document
  const safeFrames = new Map()
  let totalFrameBytes = 0
  for (const frame of page.querySelectorAll('iframe')) {
    const source = frame.getAttribute('srcdoc')
    const frameBytes = Buffer.byteLength(source || '', 'utf8')
    totalFrameBytes += frameBytes
    if (source === null || frame.hasAttribute('src') || !source.trim() || frameBytes > 2 * 1024 * 1024 || totalFrameBytes > 8 * 1024 * 1024) {
      frame.remove()
      continue
    }

    const preservedStyles = new Map()
    const sourceWithStyleTokens = source.replace(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi, (_match, _attributes, css) => {
      const styleToken = randomUUID()
      let safeCss = ''
      try {
        const stylesheet = postcss.parse(css)
        stylesheet.walkAtRules(rule => {
          if (['import', 'namespace', 'charset'].includes(rule.name.toLowerCase())) rule.remove()
        })
        stylesheet.walkDecls(declaration => {
          const value = declaration.value
          const hasUnsafeUrl = [...value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)].some(([, , url]) => !url.startsWith('#') && !/^data:image\/(?:png|gif|jpe?g|webp);base64,/i.test(url))
          if (hasUnsafeUrl || /expression\s*\(|javascript\s*:|vbscript\s*:|-moz-binding|behavior\s*:/i.test(value)) declaration.remove()
        })
        safeCss = stylesheet.toString()
      } catch {
        safeCss = ''
      }
      preservedStyles.set(styleToken, { css: safeCss })
      return `<div data-orbital-style-token="${styleToken}"></div>`
    })
    const safeSource = purify.sanitize(sourceWithStyleTokens, {
      WHOLE_DOCUMENT: true,
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'base', 'meta', 'link'],
      FORBID_ATTR: ['srcdoc', 'action', 'formaction', 'href'],
    })
    const sanitizedSource = new JSDOM(safeSource).window.document
    for (const placeholder of sanitizedSource.querySelectorAll('[data-orbital-style-token]')) {
      const preserved = preservedStyles.get(placeholder.getAttribute('data-orbital-style-token'))
      if (!preserved) { placeholder.remove(); continue }
      const style = sanitizedSource.createElement('style')
      // Inline style blocks are parsed above; discard source attributes such as nonce or event-like metadata.
      style.textContent = preserved.css
      placeholder.replaceWith(style)
    }
    const safeSourceWithStyles = '<!doctype html>\n' + sanitizedSource.documentElement.outerHTML
    const token = randomUUID()
    const placeholder = page.createElement('div')
    placeholder.setAttribute('data-orbital-srcdoc-token', token)
    for (const attribute of [...frame.attributes]) {
      if (['title', 'class', 'width', 'height', 'style'].includes(attribute.name.toLowerCase())) placeholder.setAttribute(attribute.name, attribute.value)
    }
    safeFrames.set(token, safeSourceWithStyles)
    frame.replaceWith(placeholder)
  }

  const safeHtml = purify.sanitize(page.documentElement.outerHTML, {
    WHOLE_DOCUMENT: true,
    FORBID_TAGS: ['script', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'base', 'meta', 'link'],
    FORBID_ATTR: ['srcdoc', 'action', 'formaction'],
  })
  const sanitizedPage = new JSDOM(safeHtml).window.document
  for (const placeholder of sanitizedPage.querySelectorAll('[data-orbital-srcdoc-token]')) {
    const source = safeFrames.get(placeholder.getAttribute('data-orbital-srcdoc-token'))
    if (!source) { placeholder.remove(); continue }
    const frame = sanitizedPage.createElement('iframe')
    for (const attribute of [...placeholder.attributes]) {
      if (attribute.name !== 'data-orbital-srcdoc-token') frame.setAttribute(attribute.name, attribute.value)
    }
    frame.setAttribute('sandbox', '')
    frame.setAttribute('srcdoc', source)
    placeholder.replaceWith(frame)
  }
  return '<!doctype html>\n' + sanitizedPage.documentElement.outerHTML
}

const blocked = new BlockList()
for (const [ip, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) blocked.addSubnet(ip, prefix, 'ipv4')
for (const [ip, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) blocked.addSubnet(ip, prefix, 'ipv6')

export function isPublicAddress(address) {
  const family = isIP(address)
  if (!family) return false
  if (family === 6) {
    // Only globally routable IPv6; reject mapped IPv4, NAT64 and local ranges.
    const first = parseInt(address.split(':')[0], 16)
    if (!Number.isFinite(first) || first < 0x2000 || first > 0x3fff) return false
  }
  return !blocked.check(address, family === 4 ? 'ipv4' : 'ipv6')
}

export async function validateImportUrl(value, resolveAddresses = lookup) {
  let url
  try { url = new URL(value) } catch { throw new Error('Ingresá una URL válida.') }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('Usá una URL pública HTTPS sin credenciales y con puerto estándar.')
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) throw new Error('La dirección no está disponible para importar.')
  const addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }] : await resolveAddresses(hostname, { all: true })
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) throw new Error('La URL debe apuntar a un sitio público.')
  return { url, addresses }
}

// DNS is validated again for every connection, and only the checked IPs are used.
export function createPublicLookup(resolveAddresses = lookup) {
  return (hostname, options, callback) => {
    validateImportUrl(`https://${hostname}/`, resolveAddresses).then(({ addresses }) => {
      const candidates = options.family ? addresses.filter((item) => item.family === options.family) : addresses
      if (!candidates.length) return callback(new Error('No hay una dirección pública compatible.'))
      if (options.all) callback(null, candidates)
      else callback(null, candidates[0].address, candidates[0].family)
    }, callback)
  }
}

const importDispatcher = new Agent({ connect: { timeout: 10000, lookup: createPublicLookup() } })

export async function fetchPublicUrl(value, options = {}) {
  let { url } = await validateImportUrl(value)
  for (let redirects = 0; redirects <= 5; redirects++) {
    const result = await fetch(url, { ...options, redirect: 'manual', dispatcher: importDispatcher })
    if (options.redirect === 'manual' || ![301, 302, 303, 307, 308].includes(result.status)) return result
    const location = result.headers.get('location')
    await result.body?.cancel()
    if (!location || redirects === 5) throw new Error('El enlace tiene demasiadas redirecciones.')
    ;({ url } = await validateImportUrl(new URL(location, url)))
  }
}

export async function readLimitedText(response, limit = 50 * 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body || []) {
    size += chunk.length
    if (size > limit) throw new Error('El documento supera el tamaño permitido.')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

export const documentCsp = "sandbox allow-same-origin; default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; frame-src about:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
