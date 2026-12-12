import type { HttpService } from '@nestjs/axios'
import type { Logger } from '@nestjs/common'

import type { VerificationStatus } from '../prisma/client'
import type { Swap } from '../swaps/types'

export interface SwapVerificationResult {
  verificationStatus: VerificationStatus
  hasAffiliate: boolean
  affiliateBps?: number
  affiliateAddress?: string
  verifiedSellAmountCryptoBaseUnit?: string
  actualBuyAmountCryptoBaseUnit: string | undefined
  actualAffiliateFeeAmountCryptoBaseUnit: string | undefined
  actualAffiliateFeeAssetId?: string
  actualAffiliateFeeUsd?: string
  noAffiliateReason?: string
}

export type VerifierDeps = {
  http: HttpService
  logger: Logger
}

export type Verifier = (swap: Swap, deps: VerifierDeps) => Promise<SwapVerificationResult>
