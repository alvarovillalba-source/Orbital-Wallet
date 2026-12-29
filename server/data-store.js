import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync, writeFileSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import path from 'node:path'

const datasets = {
  comunicados: [], 'site-config': null, 'simulator-config': {},
  usuarios: null, 'pay-casinos': [], 'pay-cases': [], 'pay-incidents': [],
  'pay-casos-eliminados': [], 'pay-casos-solicitudes': [],
  'pay-guides': [], notificaciones: [], portales: [], modulos: [],
  'usuarios-sesiones': [], 'usuarios-intentos-acceso': [], 'usuarios-bajas': [],
  'usuarios-auditoria-seguridad': [],
  'wallet-call-audios': [],
}
const caseDatasets = new Set(['pay-cases', 'pay-casos-eliminados', 'pay-casos-solicitudes'])
// Keep existing Mongo dataset IDs stable unless an explicit data migration
// moves their records. Login must continue reading the original `usuarios` group.
const groupFor = (name) => caseDatasets.has(name) ? 'pay-case-records' : name === 'usuarios-auditoria-seguridad' ? 'usuarios' : name
const revisions = new AsyncLocalStorage()
export const usesMongo = Boolean(process.env.ORBITAL_MONGO_HOST)

export class DataConflictError extends Error {}
export const bindDataContext = AsyncLocalStorage.bind
export const withDataContext = (callback) => revisions.run(new Map(), callback)

export async function connectMongo() {
  const { MongoClient } = await import('mongodb')
  const { ORBITAL_MONGO_HOST, ORBITAL_MONGO_USER, ORBITAL_MONGO_PASSWORD } = process.env
  if (!ORBITAL_MONGO_HOST || !ORBITAL_MONGO_USER || !ORBITAL_MONGO_PASSWORD) {
    throw new Error('Falta la configuración de conexión a MongoDB.')
  }
  const client = new MongoClient(`mongodb://${ORBITAL_MONGO_HOST}/orbital_wallet`, {
    auth: { username: ORBITAL_MONGO_USER, password: ORBITAL_MONGO_PASSWORD },
    authSource: 'orbital_wallet',
    serverSelectionTimeoutMS: 5000,
    maxPoolSize: 10,
    writeConcern: { w: 'majority', journal: true },
  })
  try {
    await client.connect()
    return client
  } catch (error) {
    await client.close()
    throw error
  }
}

let connection
let driver

async function encodeValue(client, name, value) {
  driver ??= await import('mongodb')
  const json = JSON.stringify(value)
  const normalized = JSON.parse(json)
  if (driver.BSON.calculateObjectSize({ value: normalized }) < 4 * 1024 * 1024) {
    return { inline: normalized }
  }
  const bucket = new driver.GridFSBucket(client.db('orbital_wallet'), { bucketName: 'large_datasets' })
  const upload = bucket.openUploadStream(name)
  await pipeline([Buffer.from(json)], upload)
  return { gridFsId: upload.id }
}

async function decodeValue(client, stored) {
  if (Object.hasOwn(stored, 'inline')) return stored.inline
  driver ??= await import('mongodb')
  const bucket = new driver.GridFSBucket(client.db('orbital_wallet'), { bucketName: 'large_datasets' })
  const chunks = []
  for await (const chunk of bucket.openDownloadStream(stored.gridFsId)) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
function mongoCollection(client) {
  return client.db('orbital_wallet').collection('datasets')
}

export async function checkDataStore() {
  if (usesMongo) await (await connection).db('orbital_wallet').command({ ping: 1 })
}

export async function initializeDataStore() {
  if (!usesMongo) return
  connection ??= connectMongo()
  const client = await connection
  const collection = mongoCollection(client)
  if (!await collection.findOne({ _id: 'migration-v1' })) {
    throw new Error('Ejecutá la migración de datos antes de iniciar Orbital Wallet.')
  }
  // Create datasets added after the original migration for already-running MongoDB deployments.
  await collection.updateOne(
    { _id: 'wallet-call-audios' },
    { $setOnInsert: { revision: 0, values: { 'wallet-call-audios': { inline: [] } } } },
    { upsert: true },
  )
  await collection.updateOne(
    { _id: 'pay-incidents' },
    { $setOnInsert: { revision: 0, values: { 'pay-incidents': { inline: [] } } } },
    { upsert: true },
  )
  await collection.updateOne(
    { _id: 'usuarios-bajas' },
    { $setOnInsert: { revision: 0, values: { 'usuarios-bajas': { inline: [] } } } },
    { upsert: true },
  )
  await collection.updateOne(
    { _id: 'usuarios', 'values.usuarios-auditoria-seguridad': { $exists: false } },
    { $set: { 'values.usuarios-auditoria-seguridad': { inline: [] } }, $inc: { revision: 1 } },
  )
}

async function readLegacy(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    const name = path.basename(file, '.json')
    if (error.code === 'ENOENT' && Object.hasOwn(datasets, name) && datasets[name] !== null) {
      return structuredClone(datasets[name])
    }
    throw error
  }
}

export async function readData(file) {
  if (!usesMongo) return readLegacy(file)
  const name = path.basename(file, '.json')
  const group = groupFor(name)
  const client = await connection
  const doc = await mongoCollection(client).findOne({ _id: group }, {
    projection: { revision: 1, [`values.${name}`]: 1 },
  })
  if (!doc || !Object.hasOwn(doc.values, name)) throw new Error(`Faltan datos de ${name} en MongoDB.`)
  const context = revisions.getStore()
  if (context && !context.has(group)) context.set(group, doc.revision)
  return decodeValue(client, doc.values[name])
}

export async function writeData(file, value) {
  await writeDataBatch([[file, value]])
}

export async function writeDataBatch(entries) {
  if (!usesMongo) {
    for (const [file, value] of entries) writeFileSync(file, JSON.stringify(value, null, 2))
    return
  }

  const names = entries.map(([file]) => path.basename(file, '.json'))
  const group = groupFor(names[0])
  if (!names.every((name) => groupFor(name) === group)) throw new Error('Los cambios deben pertenecer al mismo grupo.')
  const context = revisions.getStore()
  const revision = context?.get(group)
  if (revision === undefined) throw new Error(`Leé primero los datos de ${group}.`)
  const client = await connection
  const values = {}
  for (const [index, [, value]] of entries.entries()) {
    values[`values.${names[index]}`] = await encodeValue(client, names[index], value)
  }
  const result = await mongoCollection(client).updateOne(
    { _id: group, revision },
    { $set: values, $inc: { revision: 1 } },
  )
  if (!result.matchedCount) throw new DataConflictError('Otra solicitud modificó estos datos. Volvé a cargar y reintentá.')
  context.set(group, revision + 1)
}

export async function migrateLegacyData(client, dataDirectory) {
  const collection = mongoCollection(client)
  if (await collection.findOne({ _id: 'migration-v1' })) return null
  const groups = new Map()
  for (const [name, defaultValue] of Object.entries(datasets)) {
    const value = await readLegacy(path.join(dataDirectory, `${name}.json`))
    if (name === 'usuarios' && (!Array.isArray(value) || !value.some((user) => user?.role === 'administrador'))) {
      throw new Error('La copia de usuarios debe contener al menos un administrador.')
    }
    if (Array.isArray(defaultValue) && !Array.isArray(value)) throw new Error(`Formato inválido en ${name}.json.`)
    if (!Array.isArray(defaultValue) && (!value || typeof value !== 'object')) throw new Error(`Formato inválido en ${name}.json.`)
    const group = groupFor(name)
    if (!groups.has(group)) groups.set(group, {})
    groups.get(group)[name] = value
  }
  for (const [group, values] of groups) {
    if (!await collection.findOne({ _id: group }, { projection: { _id: 1 } })) {
      const encoded = {}
      for (const [name, value] of Object.entries(values)) encoded[name] = await encodeValue(client, name, value)
      await collection.updateOne({ _id: group }, { $setOnInsert: { values: encoded, revision: 0 } }, { upsert: true })
    }
    const saved = await collection.findOne({ _id: group })
    const restored = {}
    for (const name of Object.keys(values)) restored[name] = await decodeValue(client, saved.values[name])
    if (saved.revision !== 0 || JSON.stringify(restored) !== JSON.stringify(values)) {
      throw new Error(`MongoDB ya contiene datos diferentes para ${group}.`)
    }
  }
  await collection.insertOne({ _id: 'migration-v1', completedAt: new Date() })
  return Object.keys(datasets).length
}
