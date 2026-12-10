import 'reflect-metadata'

import { createHmac } from 'node:crypto'
import type { IncomingMessage, Server } from 'node:http'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { INestApplication } from '@nestjs/common'
import { HttpException } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { SecurityRateLimiter } from '@shapeshift/shared-utils'

import { BanxaApi } from './banxa.api'
import { BanxaController } from './banxa.controller'
import { ipBinding, isPublicIp } from './ip-binding'

jest.mock('@shapeshiftoss/chain-adapters', () => ({ bnOrZero: jest.fn() }))

type Received = { method?: string; url?: string; apiKey?: string; body?: Record<string, unknown> }
const received: Received[] = []
let reply: { status: number; body: unknown } = { status: 201, body: {} }
const origin = 'https://app.shapeshift.com'
const consume = jest.fn()
let banxa: Server
let app: INestApplication
let base: string

const readBody = (request: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let data = ''
    request.on('data', (chunk: Buffer) => (data += chunk.toString()))
    request.on('end', () => resolve(data))
  })

const order = {
  action: 'buy',
  crypto: 'ETH',
  blockchain: 'ETH',
  fiat: 'USD',
  walletAddress: '0x52908400098527886E0F7030069857D2E4169EE7',
  fiatAmount: '100',
}
const post = (body: unknown, requestOrigin = origin) =>
  fetch(`${base}/banxa/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: requestOrigin },
    body: JSON.stringify(body),
  })

beforeAll(async () => {
  banxa = createServer((request, response) => {
    void readBody(request).then((body) => {
      received.push({
        method: request.method,
        url: request.url,
        apiKey: request.headers['x-api-key'] as string,
        body: body ? (JSON.parse(body) as Record<string, unknown>) : undefined,
      })
      response.writeHead(reply.status, { 'content-type': 'application/json' }).end(JSON.stringify(reply.body))
    })
  })
  await new Promise<void>((resolve) => banxa.listen(0, '127.0.0.1', resolve))
  process.env.BANXA_API_URL = `http://127.0.0.1:${(banxa.address() as AddressInfo).port}/shapeshift`
  process.env.BANXA_API_KEY = 'test-key'
  process.env.BANXA_ALLOWED_ORIGINS = origin
  const module = await Test.createTestingModule({
    controllers: [BanxaController],
    providers: [BanxaApi, { provide: SecurityRateLimiter, useValue: { consume } }],
  }).compile()
  app = module.createNestApplication()
  await app.listen(0, '127.0.0.1')
  base = await app.getUrl()
})
afterAll(async () => {
  await app?.close()
  await new Promise((resolve) => banxa?.close(resolve))
})
beforeEach(() => {
  received.length = 0
  consume.mockReset()
  reply = { status: 201, body: { id: 'order-1', checkoutUrl: 'https://shapeshift.banxa.com/portal?oid=order-1' } }
  process.env.BANXA_CHECKOUT_ENABLED = 'true'
  delete process.env.BANXA_API_SECRET
})

describe('POST /banxa/orders', () => {
  test('creates the order server-side with an IP binding and returns the checkout URL', async () => {
    const response = await post(order)
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ checkoutUrl: 'https://shapeshift.banxa.com/portal?oid=order-1' })
    expect(received).toHaveLength(1)
    const [{ method, url, apiKey, body }] = received
    expect({ method, url, apiKey }).toEqual({ method: 'POST', url: '/shapeshift/v2/buy', apiKey: 'test-key' })
    expect(body).toMatchObject({
      crypto: 'ETH',
      blockchain: 'ETH',
      fiat: 'USD',
      walletAddress: order.walletAddress,
      fiatAmount: '100',
      redirectUrl: `${origin}/`,
      originalUrl: origin,
      ipBinding: [{ method: 'range', family: 'v4', value: '127.0.0.0/24' }],
    })
    expect(body?.externalCustomerId).toMatch(/^[a-f0-9]{64}$/)
    expect(body?.externalOrderId).toMatch(/^[0-9a-f-]{36}$/)
    expect(body).not.toHaveProperty('action')
  })

  test('sells use the sell endpoint and the crypto amount', async () => {
    const rest = { ...order, fiatAmount: undefined }
    const response = await post({ ...rest, action: 'sell', cryptoAmount: '0.5' })
    expect(response.status).toBe(201)
    expect(received[0].url).toBe('/shapeshift/v2/sell')
    expect(received[0].body).toMatchObject({ cryptoAmount: '0.5' })
    expect(received[0].body).not.toHaveProperty('fiatAmount')
  })

  test('hashes the IP with the key-pair secret when one is configured', async () => {
    process.env.BANXA_API_SECRET = 'test-secret'
    expect((await post(order)).status).toBe(201)
    expect(received[0].body?.ipBinding).toEqual([
      { method: 'hash', family: 'v4', value: createHmac('sha256', 'test-secret').update('127.0.0.1').digest('hex') },
    ])
  })

  test('rejects foreign or missing origins before rate limiting or calling Banxa', async () => {
    expect((await post(order, 'https://evil.example')).status).toBe(400)
    const response = await fetch(`${base}/banxa/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(order),
    })
    expect(response.status).toBe(400)
    expect(consume).not.toHaveBeenCalled()
    expect(received).toHaveLength(0)
  })

  test.each([
    ['both amounts', { ...order, cryptoAmount: '1' }],
    ['no amount', { ...order, fiatAmount: undefined }],
    ['client-supplied redirect', { ...order, redirectUrl: 'https://evil.example' }],
    ['client-supplied IP binding', { ...order, ipBinding: [] }],
    ['bad address', { ...order, walletAddress: '0x<script>' }],
    ['lowercase fiat', { ...order, fiat: 'usd' }],
    ['unknown action', { ...order, action: 'swap' }],
  ])('rejects %s', async (_, body) => {
    expect((await post(body)).status).toBe(400)
    expect(received).toHaveLength(0)
  })

  test('is unavailable while disabled', async () => {
    process.env.BANXA_CHECKOUT_ENABLED = 'false'
    expect((await post(order)).status).toBe(503)
    expect(received).toHaveLength(0)
  })

  test('stops at the per-IP limit', async () => {
    consume.mockRejectedValueOnce(new HttpException('Too many requests', 429))
    expect((await post(order)).status).toBe(429)
    expect(consume).toHaveBeenCalledWith('banxa-order-ip', '127.0.0.1', 10)
    expect(received).toHaveLength(0)
  })

  test('passes on Banxa validation messages', async () => {
    reply = { status: 422, body: { message: 'The fiat amount must be at least 20.', code: '4002' } }
    const response = await post(order)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ message: 'The fiat amount must be at least 20.' })
  })

  test('refuses a checkout URL that is not on a Banxa domain', async () => {
    reply = { status: 201, body: { id: 'order-1', checkoutUrl: 'https://banxa.com.evil.example/portal' } }
    expect((await post(order)).status).toBe(503)
  })

  test('hides upstream failures', async () => {
    reply = { status: 500, body: { message: 'internal detail' } }
    const response = await post(order)
    expect(response.status).toBe(503)
    expect(JSON.stringify(await response.json())).not.toContain('internal detail')
  })
})

describe('GET /banxa/quotes/:action', () => {
  const query = 'crypto=ETH&blockchain=ETH&fiat=USD&paymentMethodId=debit-credit-card&fiatAmount=100'
  const get = (path: string, requestOrigin = origin) => fetch(`${base}${path}`, { headers: { origin: requestOrigin } })

  test('proxies the quote with the server-held key', async () => {
    reply = { status: 200, body: { cryptoAmount: '0.03', fiatAmount: '100', processingFee: '2' } }
    const response = await get(`/banxa/quotes/buy?${query}`)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ cryptoAmount: '0.03', fiatAmount: '100' })
    expect(received[0]).toMatchObject({ method: 'GET', apiKey: 'test-key' })
    expect(received[0].url).toBe(`/shapeshift/v2/quotes/buy?${query}`)
  })

  test('normalizes numeric amounts to strings', async () => {
    reply = { status: 200, body: { cryptoAmount: 0.03, fiatAmount: 100 } }
    const response = await get(`/banxa/quotes/buy?${query}`)
    expect(await response.json()).toMatchObject({ cryptoAmount: '0.03', fiatAmount: '100' })
  })

  test.each([
    ['missing amounts', {}],
    ['null amounts', { cryptoAmount: null, fiatAmount: null }],
    ['boolean amounts', { cryptoAmount: true, fiatAmount: '100' }],
    ['nonnumeric amounts', { cryptoAmount: 'abc', fiatAmount: '100' }],
    ['negative amounts', { cryptoAmount: -1, fiatAmount: '100' }],
  ])('treats a quote with %s as unavailable', async (_, body) => {
    reply = { status: 200, body }
    expect((await get(`/banxa/quotes/buy?${query}`)).status).toBe(503)
  })

  test.each([
    ['unknown action', `/banxa/quotes/swap?${query}`],
    ['extra parameter', `/banxa/quotes/buy?${query}&partner=other`],
    ['missing amount', '/banxa/quotes/buy?crypto=ETH&blockchain=ETH&fiat=USD&paymentMethodId=debit-credit-card'],
  ])('rejects %s', async (_, path) => {
    expect((await get(path)).status).toBe(400)
    expect(received).toHaveLength(0)
  })

  test('rejects foreign origins', async () => {
    expect((await get(`/banxa/quotes/buy?${query}`, 'https://evil.example')).status).toBe(400)
    expect(received).toHaveLength(0)
  })
})

describe('ipBinding', () => {
  test('uses the /24 for IPv4 and the /64 for IPv6', () => {
    expect(ipBinding('203.0.113.77')).toEqual([{ method: 'range', family: 'v4', value: '203.0.113.0/24' }])
    expect(ipBinding('2001:db8:85a3::8a2e:370:7334')).toEqual([
      { method: 'range', family: 'v6', value: '2001:db8:85a3::/64' },
    ])
    expect(ipBinding('2001:db8:1:2:3:4:5:6')).toEqual([{ method: 'range', family: 'v6', value: '2001:db8:1:2::/64' }])
  })

  test('hashes the canonical address with the secret', () => {
    expect(ipBinding('2001:db8::1', 'secret')).toEqual([
      { method: 'hash', family: 'v6', value: createHmac('sha256', 'secret').update('2001:db8::1').digest('hex') },
    ])
  })

  test('treats proxy and loopback addresses as non-public', () => {
    expect(['10.1.2.3', '100.64.0.1', '127.0.0.1', '192.168.1.1', '::1', 'fd00::1'].some(isPublicIp)).toBe(false)
    expect(['203.0.113.77', '2001:db8::1'].every(isPublicIp)).toBe(true)
  })
})
