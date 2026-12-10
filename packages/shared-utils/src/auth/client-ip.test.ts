import { clientIp } from './client-ip'

const railway = { trustedProxies: ['100.64.0.0/10'], trustCloudflare: true }

test('uses the socket when it is not a trusted proxy', () => {
  expect(clientIp('::ffff:192.0.2.1', { 'x-real-ip': '198.51.100.5' }, railway)).toBe('192.0.2.1')
  expect(clientIp('::ffff:100.64.0.2', { 'x-real-ip': '198.51.100.5' }, { ...railway, trustedProxies: [] })).toBe(
    '100.64.0.2',
  )
})

test('takes X-Real-IP from a proxy inside a trusted range', () => {
  expect(clientIp('::ffff:100.64.0.2', { 'x-real-ip': '115.70.56.57' }, railway)).toBe('115.70.56.57')
})

test('accepts exact trusted addresses as well as ranges', () => {
  const config = { trustedProxies: ['::ffff:c000:201'], trustCloudflare: false }
  expect(clientIp('192.0.2.1', { 'x-real-ip': '198.51.100.5' }, config)).toBe('198.51.100.5')
})

test('ignores X-Forwarded-For, which Railway rewrites with its own edge address', () => {
  expect(
    clientIp(
      '::ffff:100.64.0.3',
      { 'x-forwarded-for': '1.2.3.4, 152.233.68.97', 'x-real-ip': '115.70.56.57' },
      railway,
    ),
  ).toBe('115.70.56.57')
})

test('hands over to CF-Connecting-IP only when the proxied peer is Cloudflare', () => {
  const viaCloudflare = { 'x-real-ip': '172.68.10.20', 'cf-connecting-ip': '115.70.56.57' }
  expect(clientIp('::ffff:100.64.0.2', viaCloudflare, railway)).toBe('115.70.56.57')
  expect(clientIp('::ffff:100.64.0.2', viaCloudflare, { ...railway, trustCloudflare: false })).toBe('172.68.10.20')
  // A client reaching Railway directly can send CF-Connecting-IP, but its own address is not Cloudflare's.
  expect(clientIp('::ffff:100.64.0.2', { 'x-real-ip': '203.0.113.9', 'cf-connecting-ip': '1.2.3.4' }, railway)).toBe(
    '203.0.113.9',
  )
})

test('falls back when trusted headers are missing or invalid', () => {
  expect(clientIp('::ffff:100.64.0.2', {}, railway)).toBe('100.64.0.2')
  expect(clientIp('::ffff:100.64.0.2', { 'x-real-ip': 'invalid' }, railway)).toBe('100.64.0.2')
  expect(clientIp('::ffff:100.64.0.2', { 'x-real-ip': '172.68.10.20', 'cf-connecting-ip': 'nope' }, railway)).toBe(
    '172.68.10.20',
  )
})

test('canonicalizes IPv6 addresses for consistent quota identity', () => {
  expect(clientIp('2001:0db8:0:0:0:0:0:1', {}, railway)).toBe('2001:db8::1')
  expect(
    clientIp('::ffff:100.64.0.2', { 'x-real-ip': '2606:4700::1', 'cf-connecting-ip': '2001:0db8::0001' }, railway),
  ).toBe('2001:db8::1')
})

test('preserves the unknown fallback for missing or invalid sockets', () => {
  expect(clientIp(undefined, { 'x-real-ip': '198.51.100.5' }, railway)).toBe('unknown')
  expect(clientIp('invalid', { 'x-real-ip': '198.51.100.5' }, railway)).toBe('unknown')
})
