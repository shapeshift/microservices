import type { IncomingHttpHeaders } from 'node:http'
import { BlockList, isIP } from 'node:net'

function normalizeIp(address: string): string {
  if (isIP(address) !== 6) return address
  try {
    const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1)
    const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(canonical)
    if (!mapped) return canonical
    return mapped
      .slice(1)
      .flatMap((group) => {
        const value = parseInt(group, 16)
        return [value >> 8, value & 255]
      })
      .join('.')
  } catch {
    return address
  }
}

// https://www.cloudflare.com/ips-v4 and /ips-v6, fetched 2026-12-10.
export const CLOUDFLARE_IPS = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
]

export type ClientIpConfig = {
  /** Addresses or CIDR ranges of the proxy that connects to the app. Its `X-Real-IP` is trusted. */
  trustedProxies: string[]
  /** Whether a Cloudflare address in `X-Real-IP` hands over to Cloudflare's `CF-Connecting-IP`. */
  trustCloudflare: boolean
}

const family = (ip: string) => (isIP(ip) === 6 ? 'ipv6' : 'ipv4')
const ranges = new Map<string, BlockList>()
function rangeList(entries: string[]): BlockList {
  const key = entries.join(',')
  const cached = ranges.get(key)
  if (cached) return cached
  const list = new BlockList()
  for (const entry of entries) {
    const [address, prefix] = entry.split('/')
    const ip = normalizeIp(address)
    if (!isIP(ip)) continue
    if (prefix === undefined) list.addAddress(ip, family(ip))
    else list.addSubnet(ip, Number(prefix), family(ip))
  }
  ranges.set(key, list)
  return list
}
const inRanges = (ip: string, entries: string[]) => rangeList(entries).check(ip, family(ip))

function headerIp(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name]
  return typeof value === 'string' && isIP(value.trim()) ? normalizeIp(value.trim()) : undefined
}

const envConfig = (): ClientIpConfig => ({
  trustedProxies:
    process.env.TRUSTED_PROXY_IPS?.split(',')
      .map((ip) => ip.trim())
      .filter(Boolean) ?? [],
  trustCloudflare: process.env.TRUST_CLOUDFLARE === 'true',
})

/**
 * The caller's address, following only hops that overwrite what the client sent.
 * Railway's edge connects from 100.64.0.0/10 and replaces `X-Real-IP` with whoever connected to it.
 * Behind Cloudflare that is a Cloudflare address, and Cloudflare replaces `CF-Connecting-IP`.
 * `X-Forwarded-For` is not used: Railway rewrites it and appends its own changing edge address.
 */
export function clientIp(
  socketAddress: string | undefined,
  headers: IncomingHttpHeaders = {},
  config: ClientIpConfig = envConfig(),
): string {
  if (!socketAddress || !isIP(socketAddress)) return 'unknown'
  const socket = normalizeIp(socketAddress)
  if (!inRanges(socket, config.trustedProxies)) return socket
  const proxied = headerIp(headers, 'x-real-ip')
  if (!proxied) return socket
  if (!config.trustCloudflare || !inRanges(proxied, CLOUDFLARE_IPS)) return proxied
  return headerIp(headers, 'cf-connecting-ip') ?? proxied
}
