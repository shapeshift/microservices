import { createHash, randomUUID } from 'node:crypto'
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  SetMetadata,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'

import { clientIp, SecurityRateLimiter } from '@shapeshift/shared-utils'

import { BanxaApi } from './banxa.api'
import { banxaConfig, BanxaEnabledGuard, banxaOrigins } from './config'
import { ipBinding, isPublicIp } from './ip-binding'

const amount = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,18})?$/)
  .refine((value) => Number(value) > 0)
const code = z.string().regex(/^[A-Za-z0-9-]{1,32}$/)
const fiat = z.string().regex(/^[A-Z]{3}$/)
const actionSchema = z.enum(['buy', 'sell'])
const oneAmount = (value: { fiatAmount?: string; cryptoAmount?: string }) =>
  (value.fiatAmount === undefined) !== (value.cryptoAmount === undefined)

export const quoteSchema = z
  .strictObject({
    crypto: code,
    blockchain: code,
    fiat,
    paymentMethodId: z.string().regex(/^[a-z-]{1,40}$/),
    fiatAmount: amount.optional(),
    cryptoAmount: amount.optional(),
  })
  .refine(oneAmount)

export const orderSchema = z
  .strictObject({
    action: actionSchema,
    crypto: code,
    blockchain: code,
    fiat,
    walletAddress: z.string().regex(/^[A-Za-z0-9:._-]{1,150}$/),
    fiatAmount: amount.optional(),
    cryptoAmount: amount.optional(),
  })
  .refine(oneAmount)

/**
 * Banxa Hosted Checkout through the API integration: the browser never builds a Banxa order.
 * The server creates each order, binds it to the caller's IP, and returns Banxa's single-use checkout URL.
 * Quotes go through here too, so the partner API key stays on the server.
 */
@Controller('banxa')
@SetMetadata('public-access', true)
@UseGuards(BanxaEnabledGuard)
export class BanxaController {
  constructor(
    private readonly limits: SecurityRateLimiter,
    private readonly api: BanxaApi,
  ) {}

  @Get('quotes/:action')
  @Header('Cache-Control', 'no-store')
  async quote(@Req() request: Request, @Param('action') action: string, @Query() query: unknown) {
    const parsedAction = actionSchema.safeParse(action)
    const parsed = quoteSchema.safeParse(query)
    if (!parsedAction.success || !parsed.success) throw new BadRequestException('Invalid quote request')
    this.origin(request)
    await this.limits.consume('banxa-quote-ip', this.ip(request), 60)
    await this.limits.consume('banxa-quote-global', 'all', 400)
    return this.api.quote(parsedAction.data, parsed.data)
  }

  @Post('orders')
  @Header('Cache-Control', 'no-store')
  async createOrder(@Req() request: Request, @Body() input: unknown) {
    const parsed = orderSchema.safeParse(input)
    if (!parsed.success) throw new BadRequestException('Invalid checkout request')
    const origin = this.origin(request)
    const ip = this.ip(request)
    await this.limits.consume('banxa-order-ip', ip, 10)
    await this.limits.consume('banxa-order-global', 'all', 100)
    if (process.env.NODE_ENV === 'production' && !isPublicIp(ip))
      throw new ServiceUnavailableException('Client address unavailable')
    const { action, ...order } = parsed.data
    const { checkoutUrl } = await this.api.createOrder(action, {
      ...order,
      redirectUrl: `${origin}/`,
      originalUrl: origin,
      // Stable and opaque. Banxa already receives the address itself, so hashing it hides nothing new.
      externalCustomerId: createHash('sha256').update(`banxa:${order.walletAddress.toLowerCase()}`).digest('hex'),
      externalOrderId: randomUUID(),
      ipBinding: ipBinding(ip, banxaConfig().apiSecret),
    })
    return { checkoutUrl }
  }

  private origin(request: Request): string {
    const origin = request.headers.origin
    if (!origin || !banxaOrigins().includes(origin)) throw new BadRequestException('Unsupported application origin')
    return origin
  }

  private ip(request: Request): string {
    const ip = clientIp(request.socket.remoteAddress, request.headers['x-forwarded-for'] as string | undefined)
    if (ip === 'unknown') throw new ServiceUnavailableException('Client address unavailable')
    return ip
  }
}
