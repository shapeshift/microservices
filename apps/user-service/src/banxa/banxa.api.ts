import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common'
import axios from 'axios'
import { z } from 'zod'

import { banxaConfig, isBanxaCheckoutUrl } from './config'
import type { IpBinding } from './ip-binding'

export type BanxaAction = 'buy' | 'sell'

export type BanxaQuoteParams = {
  crypto: string
  blockchain: string
  fiat: string
  paymentMethodId: string
  fiatAmount?: string
  cryptoAmount?: string
}

// https://docs.banxa.com/products/hosted-checkout/docs/api-integration/create-buy-order
export type BanxaOrderRequest = {
  crypto: string
  blockchain: string
  fiat: string
  walletAddress: string
  fiatAmount?: string
  cryptoAmount?: string
  redirectUrl: string
  originalUrl: string
  externalCustomerId: string
  externalOrderId: string
  ipBinding: IpBinding[]
}

// Banxa documents amounts as decimal strings; accept plain numbers too, but never missing, null or nonnumeric values.
const amountSchema = z.union([z.string().regex(/^\d+(?:\.\d+)?$/), z.number().nonnegative()]).transform(String)
const quoteSchema = z.looseObject({ cryptoAmount: amountSchema, fiatAmount: amountSchema })
const orderSchema = z.looseObject({ id: z.string(), checkoutUrl: z.string() })
const errorSchema = z.looseObject({ message: z.string().max(300) })

@Injectable()
export class BanxaApi {
  // A private instance: dependencies add interceptors to the default axios instance that rewrite its errors.
  private readonly http = axios.create()

  async quote(action: BanxaAction, params: BanxaQuoteParams) {
    const data = await this.request('GET', `v2/quotes/${action}`, { params })
    const parsed = quoteSchema.safeParse(data)
    if (!parsed.success) throw new ServiceUnavailableException('Provider unavailable')
    return parsed.data
  }

  async createOrder(action: BanxaAction, order: BanxaOrderRequest) {
    const data = await this.request('POST', `v2/${action}`, { data: order })
    const parsed = orderSchema.safeParse(data)
    if (!parsed.success || !isBanxaCheckoutUrl(parsed.data.checkoutUrl))
      throw new ServiceUnavailableException('Provider unavailable')
    return { id: parsed.data.id, checkoutUrl: parsed.data.checkoutUrl }
  }

  private async request(method: 'GET' | 'POST', path: string, options: { params?: object; data?: object }) {
    const { apiUrl, apiKey } = banxaConfig()
    try {
      const response = await this.http.request<unknown>({
        method,
        url: new URL(path, apiUrl).href,
        headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
        timeout: 10000,
        maxRedirects: 0,
        maxContentLength: 1024 * 1024,
        ...options,
      })
      return response.data
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined
      // Banxa rejects bad amounts and unsupported pairs with 400/422; pass its message on so the user can fix it.
      if (status === 400 || status === 422) {
        const body = errorSchema.safeParse(axios.isAxiosError(error) ? error.response?.data : undefined)
        throw new BadRequestException(body.success ? body.data.message : 'Request rejected by provider')
      }
      throw new ServiceUnavailableException('Provider unavailable')
    }
  }
}
