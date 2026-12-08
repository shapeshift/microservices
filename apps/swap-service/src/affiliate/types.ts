import { Type } from 'class-transformer'
import { IsDate, IsInt, IsOptional, Matches, Max, Min, MinDate, NotEquals } from 'class-validator'
import { zeroAddress } from 'viem'

import type { Affiliate } from '@shapeshift/prisma'

import { PaginationQueryDto } from '../swaps/types'
import { IsEvmAddress } from '../utils/validators'

import { PARTNER_CODE_REGEX } from './utils'

const PARTNER_CODE_MESSAGE = 'Partner code must be 3-32 lowercase letters or numbers (e.g. mypartnercode)'

const MIN_DATE = new Date(0)

const ZERO_RECEIVE_ADDRESS_MESSAGE = 'receiveAddress cannot be the zero address'

export type AffiliateRole = 'owner' | 'admin'

export interface ResolvedAffiliate {
  affiliate: Affiliate
  role: AffiliateRole
}

export interface AffiliateMemberResponse {
  walletAddress: string
  role: AffiliateRole
  addedBy: string | null
  createdAt: Date
}

export interface AffiliateStatsResult {
  totalSwaps: number
  totalVolumeUsd: string
  totalFeesEarnedUsd: string
}

export class AffiliateStatsQueryDto {
  @Matches(PARTNER_CODE_REGEX, { message: PARTNER_CODE_MESSAGE })
  partnerCode: string

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  @MinDate(MIN_DATE)
  startDate?: Date

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  @MinDate(MIN_DATE)
  endDate?: Date
}

export class AffiliateSwapsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Matches(PARTNER_CODE_REGEX, { message: PARTNER_CODE_MESSAGE })
  partnerCode?: string

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  @MinDate(MIN_DATE)
  startDate?: Date

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  @MinDate(MIN_DATE)
  endDate?: Date
}

export class CreateAffiliateDto {
  @IsEvmAddress()
  walletAddress: string

  @IsOptional()
  @IsEvmAddress()
  @NotEquals(zeroAddress, { message: ZERO_RECEIVE_ADDRESS_MESSAGE })
  receiveAddress?: string

  @Matches(PARTNER_CODE_REGEX, { message: PARTNER_CODE_MESSAGE })
  partnerCode: string

  @IsInt()
  @Min(0)
  @Max(1000)
  bps: number
}

export class UpdateAffiliateDto {
  @IsOptional()
  @IsEvmAddress()
  @NotEquals(zeroAddress, { message: ZERO_RECEIVE_ADDRESS_MESSAGE })
  receiveAddress?: string | null

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  bps?: number
}

export class AddAffiliateMemberDto {
  @IsEvmAddress()
  walletAddress: string
}
