import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

const file = '/backup.archive.gz'
const { AWS_REGION, ORBITAL_BACKUP_BUCKET, ORBITAL_BACKUP_KEY, ORBITAL_AWS_ACCOUNT } = process.env
const { size } = await stat(file)
if (!AWS_REGION || !ORBITAL_BACKUP_BUCKET || !ORBITAL_BACKUP_KEY || !ORBITAL_AWS_ACCOUNT) {
  throw new Error('Falta la configuración del destino de respaldo.')
}
if (size <= 0 || size > 5 * 1024 ** 3) {
  throw new Error('El respaldo debe tener un tamaño mayor a cero y de hasta 5 GiB.')
}

const hash = createHash('sha256')
for await (const chunk of createReadStream(file)) hash.update(chunk)
const checksum = hash.digest('base64')

const client = new S3Client({ region: AWS_REGION })
try {
  const result = await client.send(new PutObjectCommand({
    Bucket: ORBITAL_BACKUP_BUCKET,
    ExpectedBucketOwner: ORBITAL_AWS_ACCOUNT,
    Key: ORBITAL_BACKUP_KEY,
    Body: createReadStream(file),
    ContentLength: size,
    ContentType: 'application/gzip',
    ChecksumSHA256: checksum,
    IfNoneMatch: '*',
    ServerSideEncryption: 'AES256',
  }), { abortSignal: AbortSignal.timeout(15 * 60 * 1000) })
  if (result.ChecksumSHA256 !== checksum) {
    throw new Error('S3 no confirmó el checksum SHA-256 del respaldo.')
  }
  console.log(`Respaldo guardado: key=${ORBITAL_BACKUP_KEY} bytes=${size} sha256=${checksum}`)
} finally {
  client.destroy()
}
