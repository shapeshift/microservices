import { createHmac } from 'node:crypto'
import { BlockList, isIP } from 'node:net'

// https://docs.banxa.com/products/hosted-checkout/docs/api-integration/ip-binding
export type IpBinding = { method: 'hash' | 'range'; family: 'v4' | 'v6'; value: string }

const nonPublic = new BlockList()
nonPublic.addSubnet('0.0.0.0', 8, 'ipv4')
nonPublic.addSubnet('10.0.0.0', 8, 'ipv4')
nonPublic.addSubnet('100.64.0.0', 10, 'ipv4')
nonPublic.addSubnet('127.0.0.0', 8, 'ipv4')
nonPublic.addSubnet('169.254.0.0', 16, 'ipv4')
nonPublic.addSubnet('172.16.0.0', 12, 'ipv4')
nonPublic.addSubnet('192.168.0.0', 16, 'ipv4')
nonPublic.addAddress('::', 'ipv6')
nonPublic.addAddress('::1', 'ipv6')
nonPublic.addSubnet('fc00::', 7, 'ipv6')
nonPublic.addSubnet('fe80::', 10, 'ipv6')

// A private address here means the proxy chain hid the user's address, and the binding would reject the user.
export function isPublicIp(ip: string): boolean {
  const family = isIP(ip)
  return family !== 0 && !nonPublic.check(ip, family === 4 ? 'ipv4' : 'ipv6')
}

// Expects the canonical form clientIp returns: dotted IPv4, or compressed lowercase IPv6.
export function ipBinding(ip: string, secret?: string): IpBinding[] {
  const version = isIP(ip)
  if (!version) throw new Error('Invalid client address')
  const family = version === 4 ? 'v4' : 'v6'
  if (secret) return [{ method: 'hash', family, value: createHmac('sha256', secret).update(ip).digest('hex') }]
  if (family === 'v4') return [{ method: 'range', family, value: `${ip.split('.').slice(0, 3).join('.')}.0/24` }]
  const [head, tail] = ip.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups =
    tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right]
  const network = new URL(`http://[${groups.slice(0, 4).join(':')}::]/`).hostname.slice(1, -1)
  return [{ method: 'range', family, value: `${network}/64` }]
}
