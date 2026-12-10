import 'reflect-metadata'

import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

import { BanxaApi } from '../apps/user-service/src/banxa/banxa.api'
import { BanxaController } from '../apps/user-service/src/banxa/banxa.controller'
import { ipBinding } from '../apps/user-service/src/banxa/ip-binding'
import { PrismaService } from '../apps/user-service/src/prisma/prisma.service'
import { clientIp, SecurityRateLimiter } from '../packages/shared-utils'

const providerPort = 3998
const apiPort = 3002
const apiKey = 'local-test-only'
const origins = ['http://localhost:5173', 'http://127.0.0.1:5173']
const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

if (process.env.NODE_ENV === 'production') throw new Error('The local simulator cannot run in production')
process.env.NODE_ENV = 'development'
const databaseUrl =
  process.env.ONRAMPER_LOCAL_DATABASE_URL ?? 'postgresql://onramper:local-test-only@127.0.0.1:55439/onramper_local'
const database = new URL(databaseUrl)
if (!['localhost', '127.0.0.1'].includes(database.hostname) || database.pathname !== '/onramper_local')
  throw new Error('The simulator requires a local database named onramper_local')
// BANXA_SANDBOX_API_KEY sends orders to Banxa's sandbox instead of the simulator.
const sandboxKey = process.env.BANXA_SANDBOX_API_KEY
Object.assign(process.env, {
  DATABASE_URL: databaseUrl,
  BANXA_CHECKOUT_ENABLED: 'true',
  BANXA_API_URL: sandboxKey
    ? 'https://api.banxa-sandbox.com/shapeshift/'
    : `http://localhost:${providerPort}/shapeshift/`,
  BANXA_API_KEY: sandboxKey ?? apiKey,
  BANXA_API_SECRET: '',
  BANXA_ALLOWED_ORIGINS: origins.join(','),
  TRUSTED_PROXY_IPS: '',
})

type Order = { body: Record<string, unknown>; action: string; createdAt: number; opened: boolean }
const orders = new Map<string, Order>()

// Mimics the parts of Banxa's v2 API the app depends on: x-api-key auth, required IP binding,
// and a single-use checkout URL that must be opened from the bound network within a minute.
const provider = createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store')
  const url = new URL(request.url ?? '/', `http://localhost:${providerPort}`)
  const json = (status: number, data: unknown) =>
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
  const html = (status: number, body: string) =>
    response
      .writeHead(status, { 'Content-Type': 'text/html' })
      .end(`<!doctype html><title>Banxa simulator</title>${body}`)

  const api = /^\/shapeshift\/v2\/(?:(buy|sell)|quotes\/(buy|sell))$/.exec(url.pathname)
  if (api) {
    if (request.headers['x-api-key'] !== apiKey) return json(401, { message: 'Unauthorized' })
    const quoteAction = api[2]
    if (quoteAction && request.method === 'GET') {
      const fiatAmount = Number(url.searchParams.get('fiatAmount') ?? 0)
      const cryptoAmount = Number(url.searchParams.get('cryptoAmount') ?? 0)
      if (!url.searchParams.get('crypto') || !url.searchParams.get('fiat') || !(fiatAmount || cryptoAmount))
        return json(422, { message: 'crypto, fiat and an amount are required.', code: '4002' })
      return json(200, {
        paymentMethodId: url.searchParams.get('paymentMethodId'),
        fiatAmount: String(fiatAmount || cryptoAmount * 2000),
        cryptoAmount: String(cryptoAmount || fiatAmount / 2000),
        processingFee: '0',
        networkFee: '0',
        partnerFee: '0',
      })
    }
    if (api[1] && request.method === 'POST') {
      let raw = ''
      request.on('data', (chunk: Buffer) => (raw += chunk.toString()))
      request.on('end', () => {
        const body = (() => {
          try {
            const parsed: unknown = JSON.parse(raw || '{}')
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? (parsed as Record<string, unknown>)
              : undefined
          } catch {
            return undefined
          }
        })()
        if (!body) return json(400, { message: 'Request body must be a JSON object.', code: '4002' })
        if (!Array.isArray(body.ipBinding) || !body.ipBinding.length)
          return json(422, { message: 'The ipBinding field is required.', code: 'IP_BINDING_MISSING' })
        if (!body.crypto || !body.fiat || !body.redirectUrl || (api[1] === 'buy' && !body.walletAddress))
          return json(422, { message: 'crypto, fiat, walletAddress and redirectUrl are required.', code: '4002' })
        if (Number(body.fiatAmount) > 0 && Number(body.fiatAmount) < 20)
          return json(422, { message: 'The fiat amount must be at least 20.', code: '4002' })
        const id = randomUUID()
        orders.set(id, { body, action: api[1], createdAt: Date.now(), opened: false })
        json(201, {
          id,
          checkoutUrl: `http://localhost:${providerPort}/portal?oid=${id}`,
          externalOrderId: body.externalOrderId,
          externalCustomerId: body.externalCustomerId,
          fiat: body.fiat,
          fiatAmount: body.fiatAmount ?? null,
          crypto: body.crypto,
          cryptoAmount: body.cryptoAmount ?? null,
          blockchain: body.blockchain,
        })
      })
      return
    }
  }

  if (url.pathname === '/portal') {
    const order = orders.get(url.searchParams.get('oid') ?? '')
    if (!order) return html(404, '<h1>Unknown order</h1>')
    if (order.opened) return html(410, '<h1>Checkout already opened</h1><p>Checkout URLs are single-use.</p>')
    if (Date.now() - order.createdAt > 60_000) return html(410, '<h1>Checkout expired</h1>')
    const visitor = clientIp(request.socket.remoteAddress)
    const expected = JSON.stringify(order.body.ipBinding)
    if (JSON.stringify(ipBinding(visitor)) !== expected)
      return html(403, `<h1>IP binding mismatch</h1><p>${escapeHtml(visitor)} is outside ${escapeHtml(expected)}</p>`)
    order.opened = true
    const rows = ['crypto', 'blockchain', 'fiat', 'fiatAmount', 'cryptoAmount', 'walletAddress', 'redirectUrl']
      .filter((field) => order.body[field] !== undefined)
      .map(
        (field) =>
          `<tr><th>${field}</th><td>${escapeHtml(JSON.stringify(order.body[field]).replace(/^"|"$/g, ''))}</td></tr>`,
      )
      .join('')
    return html(
      200,
      `<h1>Server-created ${escapeHtml(order.action)} order passed</h1><p>Local simulation only. No purchase or transfer was made.</p><table>${rows}<tr><th>ipBinding</th><td>${escapeHtml(expected)}</td></tr></table><p>Reloading this page fails: the checkout URL is now consumed.</p>`,
    )
  }
  html(404, '<h1>Banxa simulator</h1><p>Open the trading app at http://localhost:5173 and pick Banxa.</p>')
})

@Module({
  controllers: [BanxaController],
  providers: [
    { provide: PrismaService, useFactory: () => new PrismaService() },
    BanxaApi,
    SecurityRateLimiter,
    { provide: 'SECURITY_DB', useExisting: PrismaService },
  ],
})
class LocalBanxaModule {}

async function main() {
  await new Promise<void>((resolve, reject) => {
    provider.once('error', reject)
    provider.listen(providerPort, '127.0.0.1', resolve)
  })
  const app = await NestFactory.create(LocalBanxaModule, { logger: ['error', 'warn'] })
  app.enableCors({ origin: origins, allowedHeaders: ['Content-Type'] })
  app
    .getHttpAdapter()
    .get('/health', (_, response: { json: (value: unknown) => void }) =>
      response.json({ status: 'ok', simulator: true }),
    )
  await app.listen(apiPort, '127.0.0.1')
  console.log(`Local Banxa checkout API: http://localhost:${apiPort}`)
  console.log(
    sandboxKey
      ? `Orders and quotes go to Banxa's sandbox (${process.env.BANXA_API_URL})`
      : `Local Banxa simulator: http://localhost:${providerPort}`,
  )
  console.log('Frontend: use the banxa:local command in the web worktree.')
  const stop = async () => {
    provider.close()
    await app.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Local startup failed')
  provider.close()
  process.exitCode = 1
})
