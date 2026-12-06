import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'

const roots = {
  'document-assets': ['public', 'document-assets'],
  'pay-casos-imagenes': ['data', 'pay-casos-imagenes'],
  'pay-guide-documents': ['data', 'pay-guide-documents'],
  'pay-documents': ['data', 'pay-documents'],
  'wallet-call-audios': ['data', 'wallet-call-audios'],
}
const imageTypes = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif',
}
const bucket = process.env.ORBITAL_S3_BUCKET
export const usesS3 = Boolean(bucket)
const noStore = 'private, no-store'
let sdkPromise

function storage() {
  sdkPromise ??= Promise.all([import('@aws-sdk/client-s3'), import('@aws-sdk/s3-request-presigner')]).then(
    ([sdk, presigner]) => ({ ...sdk, ...presigner, client: new sdk.S3Client({ region: process.env.AWS_REGION || 'us-east-2' }) }),
  )
  return sdkPromise
}

function location(namespace, filename) {
  if (!Object.hasOwn(roots, namespace) || typeof filename !== 'string' ||
      filename.includes('\\') || /[\x00-\x1f\x7f]/.test(filename) ||
      filename.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('Ruta de archivo inválida.')
  }
  const root = path.resolve(...roots[namespace])
  return { root, file: path.join(root, filename), Key: `assets/${namespace}/${filename}` }
}

async function legacyFile({ root, file }) {
  try {
    const [realRoot, realFile] = await Promise.all([fs.realpath(root), fs.realpath(file)])
    if (realFile.startsWith(realRoot + path.sep) && (await fs.stat(realFile)).isFile()) return realFile
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
  }
  return null
}

const missing = (error) => error.$metadata?.httpStatusCode === 404

export async function saveAsset(namespace, filename, bytes, contentType) {
  const target = location(namespace, filename)
  if (!usesS3) {
    await fs.mkdir(path.dirname(target.file), { recursive: true })
    await fs.writeFile(target.file, bytes)
    return
  }
  const { client, PutObjectCommand } = await storage()
  await client.send(new PutObjectCommand({
    Bucket: bucket, Key: target.Key, Body: bytes,
    ContentType: contentType || imageTypes[path.extname(filename)] || 'application/octet-stream',
    CacheControl: noStore,
  }))
}

export async function readAsset(namespace, filename) {
  const target = location(namespace, filename)
  if (usesS3) {
    const { client, GetObjectCommand } = await storage()
    try {
      const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: target.Key }))
      return Buffer.from(await object.Body.transformToByteArray())
    } catch (error) {
      if (!missing(error)) throw error
    }
  }
  const previous = await legacyFile(target)
  return previous ? fs.readFile(previous) : null
}

export async function deleteAsset(namespace, filename) {
  const target = location(namespace, filename)
  if (usesS3) {
    const { client, DeleteObjectCommand } = await storage()
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: target.Key }))
    return
  }
  try { await fs.unlink(target.file) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

export function downloadDisposition(mode, filename) {
  const safe = path.basename(filename).replace(/[\r\n"\\]/g, '_').slice(0, 150)
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_')
  const encoded = encodeURIComponent(safe.toWellFormed()).replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16))
  return `${mode}; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

function parseByteRange(rangeHeader, size) {
  if (!rangeHeader) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
  if (!match || (!match[1] && !match[2])) return { invalid: true }
  let start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  let end = match[2] && match[1] ? Number(match[2]) : size - 1
  if (!match[1] && match[2]) end = size - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) return { invalid: true }
  return { start, end: Math.min(end, size - 1) }
}

function sendUnsatisfiableRange(response, size) {
  response.statusCode = 416
  response.setHeader('Content-Range', `bytes */${size}`)
  response.setHeader('Accept-Ranges', 'bytes')
  response.end()
}

export async function serveAsset(response, namespace, filename, { contentType, disposition, head = false, rangeHeader = '' } = {}) {
  const target = location(namespace, filename)
  response.setHeader('Cache-Control', noStore)
  if (usesS3) {
    const { client, HeadObjectCommand, GetObjectCommand, getSignedUrl } = await storage()
    try {
      const object = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: target.Key }))
      const size = Number(object.ContentLength || 0)
      const range = !head ? parseByteRange(rangeHeader, size) : null
      if (range?.invalid) return sendUnsatisfiableRange(response, size), true
      if (head) {
        response.setHeader('Content-Type', contentType || object.ContentType || 'application/octet-stream')
        if (object.ContentLength !== undefined) response.setHeader('Content-Length', object.ContentLength)
        response.setHeader('Accept-Ranges', 'bytes')
        if (disposition) response.setHeader('Content-Disposition', disposition)
        response.end()
        return true
      }
      if (range) {
        const rangedObject = await client.send(new GetObjectCommand({ Bucket: bucket, Key: target.Key, Range: `bytes=${range.start}-${range.end}` }))
        response.statusCode = 206
        response.setHeader('Content-Type', contentType || object.ContentType || 'application/octet-stream')
        response.setHeader('Accept-Ranges', 'bytes')
        response.setHeader('Content-Length', rangedObject.ContentLength ?? range.end - range.start + 1)
        response.setHeader('Content-Range', rangedObject.ContentRange || `bytes ${range.start}-${range.end}/${size}`)
        if (disposition) response.setHeader('Content-Disposition', disposition)
        await pipeline(rangedObject.Body, response)
        return true
      }
      const signed = await getSignedUrl(client, new GetObjectCommand({
        Bucket: bucket, Key: target.Key,
        ResponseContentType: contentType,
        ResponseContentDisposition: disposition,
        ResponseCacheControl: noStore,
      }), { expiresIn: 300 })
      response.writeHead(302, { Location: signed })
      response.end()
      return true
    } catch (error) {
      if (!missing(error)) throw error
    }
  }
  const previous = await legacyFile(target)
  if (!previous) return false
  const { size } = await fs.stat(previous)
  const range = !head ? parseByteRange(rangeHeader, size) : null
  if (range?.invalid) return sendUnsatisfiableRange(response, size), true
  response.setHeader('Content-Type', contentType || 'application/octet-stream')
  response.setHeader('Accept-Ranges', 'bytes')
  if (disposition) response.setHeader('Content-Disposition', disposition)
  if (head) {
    response.setHeader('Content-Length', size)
    response.end()
  } else if (range) {
    response.statusCode = 206
    response.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
    response.setHeader('Content-Length', range.end - range.start + 1)
    await pipeline(createReadStream(previous, range), response)
  } else {
    response.setHeader('Content-Length', size)
    await pipeline(createReadStream(previous), response)
  }
  return true
}
