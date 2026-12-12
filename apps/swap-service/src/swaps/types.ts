import { Type } from 'class-transformer'
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator'

import type { SwapMetadata, SwapperName } from '@shapeshiftoss/swapper'
import type { Asset } from '@shapeshiftoss/types'

import type { AttributionStatus, Swap as PrismaSwap } from '../prisma/client'

export type SwapStatus = 'IDLE' | 'PENDING' | 'SUCCESS' | 'FAILED'

export interface CreateSwapDto {
  swapId: string
  userId?: string
  sellAsset: Asset
  buyAsset: Asset
  sellTxHash?: string
  sellAmountCryptoBaseUnit: string
  expectedBuyAmountCryptoBaseUnit: string
  source: string
  swapperName: SwapperName
  sellAccountId: string
  buyAccountId: string
  receiveAddress: string
  affiliateBps: number
  shapeshiftBps: number
  isStreaming?: boolean
  metadata?: Record<string, any>
  partnerAddress?: string
  partnerBps?: number
  partnerCode?: string
  origin?: 'web' | 'api'
  quotedAt?: string
}

export interface UpdateSwapStatusDto {
  swapId: string
  status: SwapStatus
  sellTxHash?: string
  buyTxHash?: string
  txLink?: string
  statusMessage?: string
}

export interface SwapStatusResponse {
  status: SwapStatus
  sellTxHash?: string
  buyTxHash?: string
  txLink?: string
  statusMessage: string
}

export type Swap = Omit<
  PrismaSwap,
  'sellAsset' | 'buyAsset' | 'metadata' | 'affiliateVerificationDetails' | 'swapperName'
> & {
  sellAsset: Asset
  buyAsset: Asset
  swapperName: SwapperName
  metadata: SwapMetadata
  affiliateVerificationDetails: AffiliateVerificationDetails | null
}

export type AttributionDetails = {
  checked: boolean
  reason: string
  blockTime?: number
  quotedAt?: number
  resolvedBy?: 'deadline'
}

export type AttributionVerdict = {
  status: AttributionStatus
  details: AttributionDetails
}

export type AffiliateVerificationDetails = {
  affiliateBps?: number
  affiliateAddress?: string
  verifiedSellAmountCryptoBaseUnit?: string
  hasAffiliate: boolean
  reason?: string
  resolvedBy?: 'deadline'
}

export type UsdPrices = {
  sellAssetUsd: string | null
  buyAssetUsd: string | null
  affiliateAssetUsd: string | null
}

export type PaginatedSwaps = {
  swaps: Swap[]
  nextCursor: string | null
}

export class PaginationQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50

  @IsOptional()
  @IsString()
  cursor?: string
}
