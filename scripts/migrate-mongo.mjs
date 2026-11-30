import path from 'node:path'
import { connectMongo, migrateLegacyData } from '../server/data-store.js'

try {
  const client = await connectMongo()
  try {
    const count = await migrateLegacyData(client, path.resolve('data'))
    console.log(count === null ? 'Migración ya aplicada.' : `Migración verificada: ${count} conjuntos de datos.`)
  } finally {
    await client.close()
  }
} catch (error) {
  console.error('Error de migración:', error.message)
  process.exitCode = 1
}
