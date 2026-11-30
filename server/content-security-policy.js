import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { editorFrameScript } from '../src/html-document-editor-script.js'

function scriptHash(source) {
  const digest = createHash('sha256').update(source.replace(/\r\n?/g, '\n')).digest('base64')
  return `'sha256-${digest}'`
}

function inlineHashes(file) {
  const html = readFileSync(file, 'utf8')
  return Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi))
    .filter(([, attributes, source]) => source.trim() && !/\bsrc\s*=/i.test(attributes))
    .map(([, , source]) => scriptHash(source))
}

function createPolicy(file, studio) {
  const scripts = ["'self'", ...inlineHashes(file)]
  const connections = ["'self'"]
  if (studio) {
    scripts.push('https://cdn.jsdelivr.net', "'wasm-unsafe-eval'")
    connections.push('https://cdn.jsdelivr.net')
  } else {
    // The sandboxed srcdoc editor inherits the shell's policy.
    scripts.push(scriptHash(editorFrameScript))
    const bucket = process.env.ORBITAL_S3_BUCKET
    const region = process.env.AWS_REGION || 'us-east-2'
    if (/^[a-z0-9][a-z0-9.-]*$/.test(bucket || '') && /^[a-z0-9-]+$/.test(region)) {
      connections.push(`https://${bucket}.s3.${region}.amazonaws.com`, `https://s3.${region}.amazonaws.com`)
    }
  }

  return [
    "default-src 'self'",
    `script-src ${scripts.join(' ')}`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    `connect-src ${connections.join(' ')}`,
    "worker-src 'self' blob:",
    studio ? "frame-src 'none'" : "frame-src 'self' blob:",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    studio ? "form-action 'none'" : "form-action 'self'",
  ].join('; ')
}

export function previewContentSecurityPolicy() {
  return {
    name: 'orbital-preview-content-security-policy',
    configurePreviewServer(server) {
      const dist = path.resolve(server.config.root, server.config.build.outDir)
      const policies = new Map()
      for (const [filename, studio] of [['index.html', false], ['orbital-studio.html', true]]) {
        const file = path.join(dist, filename)
        if (existsSync(file)) policies.set('/' + filename, createPolicy(file, studio))
      }
      const apply = (request, response, next) => {
        if (request.method === 'GET' || request.method === 'HEAD') {
          let normalized
          try { normalized = decodeURIComponent(new URL(request.url, 'http://localhost').pathname) }
          catch { return next() }
          const policy = policies.get(normalized)
          if (policy) response.setHeader('Content-Security-Policy', policy)
        }
        next()
      }
      server.middlewares.use(apply)
      // Preview first handles literal files and then rewrites SPA routes to index.html.
      return () => server.middlewares.use(apply)
    },
  }
}
