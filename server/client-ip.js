import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

function normalizeIp(value) {
  if (typeof value !== 'string') return null
  const family = isIP(value)
  if (family === 4) return value
  if (family !== 6 || value.includes('%')) return null

  const address = new URL(`http://[${value}]/`).hostname.slice(1, -1)
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(address)
  if (!mapped) return address

  const high = parseInt(mapped[1], 16)
  const low = parseInt(mapped[2], 16)
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

export function createClientIpResolver(proxyHost, resolve = lookup) {
  let refreshAt = 0
  let proxyAddresses

  return async (request) => {
    const peer = normalizeIp(request.socket.remoteAddress) || 'unknown'
    const forwarded = normalizeIp(request.headers['x-orbital-client-ip'])
    if (!proxyHost || !forwarded) return peer

    if (Date.now() >= refreshAt) {
      refreshAt = Date.now() + 30_000
      proxyAddresses = resolve(proxyHost, { all: true })
        .then((records) => new Set(records.map(({ address }) => normalizeIp(address))))
        .catch(() => new Set())
    }
    return (await proxyAddresses).has(peer) ? forwarded : peer
  }
}
