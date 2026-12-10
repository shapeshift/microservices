import { CanActivate, Injectable, ServiceUnavailableException } from '@nestjs/common'

import { isAllowedUrl } from '../onramper/config'

export type BanxaConfig = {
  apiUrl: string
  apiKey: string
  apiSecret?: string
}

// Kill switch for the whole provider: quotes and orders both fail when disabled.
@Injectable()
export class BanxaEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env.BANXA_CHECKOUT_ENABLED !== 'true')
      throw new ServiceUnavailableException('Banxa checkout is temporarily unavailable')
    return true
  }
}

export function banxaOrigins(): string[] {
  const values = process.env.BANXA_ALLOWED_ORIGINS?.split(',').map((value) => value.trim()) ?? []
  if (!values.length || values.some((value) => !isAllowedUrl(value, true)))
    throw new ServiceUnavailableException('Invalid checkout origin configuration')
  return values
}

// BANXA_API_URL includes the partner path, e.g. https://api.banxa.com/shapeshift/
export function banxaConfig(): BanxaConfig {
  const { BANXA_API_URL: apiUrl, BANXA_API_KEY: apiKey, BANXA_API_SECRET: apiSecret } = process.env
  if (!apiUrl || !apiKey || !isAllowedUrl(apiUrl)) throw new ServiceUnavailableException('Banxa is not configured')
  const url = new URL(apiUrl)
  if (url.search || url.hash) throw new ServiceUnavailableException('Banxa is not configured')
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return { apiUrl: url.href, apiKey, apiSecret: apiSecret || undefined }
}

export function isBanxaCheckoutUrl(value: string): boolean {
  if (!isAllowedUrl(value)) return false
  const { hostname } = new URL(value)
  return (
    ['banxa.com', 'banxa-sandbox.com'].some((domain) => hostname === domain || hostname.endsWith(`.${domain}`)) ||
    (process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(hostname))
  )
}
