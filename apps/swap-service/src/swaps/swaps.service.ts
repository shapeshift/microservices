import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common'

import { Prisma } from '@shapeshift/prisma'
import { CreateSwapDto, Fees, SwapStatus, SwapStatusResponse, UpdateSwapStatusDto } from '@shapeshift/shared-types'
import { NotificationsServiceClient, UserServiceClient } from '@shapeshift/shared-utils'
import { swappers } from '@shapeshiftoss/swapper'
import { TxStatus } from '@shapeshiftoss/unchained-client'

import { BlockTimeService } from '../lib/block-time.service'
import { AptosChainAdapterService } from '../lib/chain-adapters/aptos.service'
import { CosmosSdkChainAdapterService } from '../lib/chain-adapters/cosmos-sdk.service'
import { EvmChainAdapterService } from '../lib/chain-adapters/evm.service'
import { NearChainAdapterService } from '../lib/chain-adapters/near.service'
import { SolanaChainAdapterService } from '../lib/chain-adapters/solana.service'
import { StarknetChainAdapterService } from '../lib/chain-adapters/starknet.service'
import { SuiChainAdapterService } from '../lib/chain-adapters/sui.service'
import { TonChainAdapterService } from '../lib/chain-adapters/ton.service'
import { TronChainAdapterService } from '../lib/chain-adapters/tron.service'
import { UtxoChainAdapterService } from '../lib/chain-adapters/utxo.service'
import { DepositDetectionService } from '../lib/deposit-detection.service'
import { PrismaService } from '../prisma/prisma.service'
import { getNextCursor, swapCursorArgs } from '../utils/pagination'
import { VERIFIABLE_SWAPPERS } from '../verification/registry'
import { SwapVerificationService } from '../verification/swap-verification.service'

import {
  ABANDON_BATCH_SIZE,
  ABANDONED_STATUS_PREFIX,
  ACTIVE_STATUSES,
  ATTRIBUTION_BATCH_SIZE,
  ATTRIBUTION_DEADLINE_BATCH_SIZE,
  HOUR_MS,
  MISSING_PRICE_BATCH_SIZE,
  PENDING_TIMEOUT_MS,
  REFERRER_FEE_RATE,
} from './constants'
import { buildChainAdapterAsserts, getSwapperConfig } from './swapper-config'
import { acceptedSellTxKey, canonicalizeOptionalTxHash } from './tx-hash'
import type {
  AffiliateVerificationDetails,
  AggregateFeesParams,
  AttributionDetails,
  AttributionVerdict,
  FeeTotals,
  PaginatedSwaps,
  Swap,
} from './types'
import { PaginationQueryDto } from './types'
import {
  buildStatusNotification,
  calculateFeeForSwap,
  computeSellAmountUsd,
  describeError,
  fetchUsdPrices,
  getExternalPaymentSwappers,
  isExternallyPaid,
  isPastResolutionDeadline,
  isSettledStatus,
  resolutionCutoff,
  resolveAttributionFromChain,
  resolveMissingPrices,
  resolveStalledSwap,
  toQuotedAt,
  toSwap,
  toSwapperSwap,
} from './utils'

const logger = new Logger('SwapsService')

const pendingTxWhere = (): Prisma.SwapWhereInput => ({
  status: { in: ACTIVE_STATUSES },
  OR: [{ sellTxHash: { not: null } }, { swapperName: { in: getExternalPaymentSwappers() } }],
})

@Injectable()
export class SwapsService {
  private readonly notificationsClient: NotificationsServiceClient
  private readonly userServiceClient: UserServiceClient
  private readonly chainAdapterAsserts: ReturnType<typeof buildChainAdapterAsserts>

  constructor(
    private prisma: PrismaService,
    private swapVerificationService: SwapVerificationService,
    evmChainAdapterService: EvmChainAdapterService,
    utxoChainAdapterService: UtxoChainAdapterService,
    cosmosSdkChainAdapterService: CosmosSdkChainAdapterService,
    solanaChainAdapterService: SolanaChainAdapterService,
    tronChainAdapterService: TronChainAdapterService,
    suiChainAdapterService: SuiChainAdapterService,
    nearChainAdapterService: NearChainAdapterService,
    starknetChainAdapterService: StarknetChainAdapterService,
    tonChainAdapterService: TonChainAdapterService,
    aptosChainAdapterService: AptosChainAdapterService,
    private blockTimeService: BlockTimeService,
    private depositDetectionService: DepositDetectionService,
  ) {
    this.notificationsClient = new NotificationsServiceClient()
    this.userServiceClient = new UserServiceClient()
    this.chainAdapterAsserts = buildChainAdapterAsserts({
      evmChainAdapterService,
      utxoChainAdapterService,
      cosmosSdkChainAdapterService,
      solanaChainAdapterService,
      tronChainAdapterService,
      suiChainAdapterService,
      nearChainAdapterService,
      starknetChainAdapterService,
      tonChainAdapterService,
      aptosChainAdapterService,
    })
  }

  async createSwap(data: CreateSwapDto): Promise<Swap> {
    try {
      const [referralCode, prices, partner] = await Promise.all([
        this.getReferralCode(data.userId),
        fetchUsdPrices(data),
        this.resolvePartner(data),
      ])

      const sellAmountUsd = computeSellAmountUsd(
        data.sellAmountCryptoBaseUnit,
        data.sellAsset.precision,
        prices.sellAssetUsd,
      )

      if (referralCode) logger.debug(`Found referral code ${referralCode} for user ${data.userId}`)

      const swap = toSwap(
        await this.prisma.swap.create({
          data: {
            swapId: data.swapId,
            sellAsset: data.sellAsset,
            buyAsset: data.buyAsset,
            sellTxHash: canonicalizeOptionalTxHash(data.sellAsset.chainId, data.sellTxHash) ?? null,
            sellAmountCryptoBaseUnit: data.sellAmountCryptoBaseUnit,
            expectedBuyAmountCryptoBaseUnit: data.expectedBuyAmountCryptoBaseUnit,
            source: data.source,
            swapperName: data.swapperName,
            sellAccountId: data.sellAccountId,
            buyAccountId: data.buyAccountId,
            receiveAddress: data.receiveAddress,
            isStreaming: data.isStreaming ?? false,
            metadata: (data.metadata ?? {}) as Prisma.InputJsonValue,
            userId: data.userId ?? 'api',
            referralCode,
            sellAssetUsd: prices.sellAssetUsd,
            buyAssetUsd: prices.buyAssetUsd,
            partnerAddress: partner.partnerAddress,
            partnerCode: partner.partnerCode,
            partnerBps: data.partnerBps,
            affiliateBps: data.affiliateBps,
            shapeshiftBps: data.shapeshiftBps,
            origin: data.origin ?? null,
            quotedAt: toQuotedAt(data.quotedAt),
          },
        }),
      )

      logger.log(
        [
          `Swap created: ${swap.swapId}`,
          referralCode && `referral ${referralCode}`,
          (partner.partnerCode ?? partner.partnerAddress) && `partner ${partner.partnerCode ?? partner.partnerAddress}`,
          sellAmountUsd && `$${sellAmountUsd}`,
        ]
          .filter(Boolean)
          .join(' | '),
      )

      return swap
    } catch (error) {
      logger.error('Failed to create swap', error)
      throw error
    }
  }

  private async getReferralCode(userId: string | undefined): Promise<string | null> {
    if (!userId) return null
    return this.userServiceClient.getUserReferralCode(userId)
  }

  private async resolvePartner(
    data: CreateSwapDto,
  ): Promise<{ partnerCode: string | null; partnerAddress: string | null }> {
    if (data.partnerCode) {
      try {
        const affiliate = await this.prisma.affiliate.findUnique({
          where: { partnerCode: data.partnerCode },
          select: { partnerCode: true, receiveAddress: true, walletAddress: true, isActive: true },
        })

        if (affiliate && !affiliate.isActive) {
          logger.warn(`Refusing to attribute swap to deactivated partner ${data.partnerCode}`)
        }

        if (affiliate?.isActive) {
          return {
            partnerCode: affiliate.partnerCode,
            partnerAddress: affiliate.receiveAddress ?? affiliate.walletAddress,
          }
        }
      } catch (error) {
        logger.error(`Failed to resolve partner code ${data.partnerCode}:`, error)
        throw error
      }
    }

    if (data.partnerAddress) {
      try {
        const matches = await this.prisma.affiliate.findMany({
          where: {
            isActive: true,
            OR: [{ walletAddress: data.partnerAddress }, { receiveAddress: data.partnerAddress }],
          },
          select: { partnerCode: true },
          take: 2,
        })

        return {
          partnerCode: matches.length === 1 ? matches[0].partnerCode : null,
          partnerAddress: data.partnerAddress,
        }
      } catch (error) {
        logger.error(`Failed to resolve partner address ${data.partnerAddress}:`, error)
        throw error
      }
    }

    return { partnerCode: null, partnerAddress: null }
  }

  // hashes are stored in one spelling per chain, so the same transaction can't be claimed again under another
  private async canonicalSellTxHash(
    swapId: string,
    sellTxHash: string | undefined,
  ): Promise<{ sellTxHash: string | undefined; chainId: string | undefined }> {
    if (!sellTxHash) return { sellTxHash, chainId: undefined }

    const row = await this.prisma.swap.findUnique({ where: { swapId }, select: { sellAsset: true } })
    const chainId = (row?.sellAsset as { chainId?: string } | null | undefined)?.chainId

    return { sellTxHash: chainId ? canonicalizeOptionalTxHash(chainId, sellTxHash) : sellTxHash, chainId }
  }

  // An accepted claim names the transaction it was checked against. When the swap reports a different one, the
  // claim goes back to pending and is resolved again against the new hash; a respelling of the same hash keeps it.
  // Verification evidence is likewise tied to the transaction it checked, so it is cleared for the new one to be
  // verified. The row is locked before the claim reset, so an acceptance can't land in between.
  private async writeSellTx(
    swapId: string,
    sellTxHash: string | undefined,
    chainId: string | undefined,
    data: Prisma.SwapUpdateInput,
  ) {
    if (!sellTxHash || !chainId) return this.prisma.swap.update({ where: { swapId }, data: { ...data, sellTxHash } })

    const key = acceptedSellTxKey(chainId, sellTxHash)

    const [, , , updated] = await this.prisma.$transaction([
      // stored hashes are canonical, so a respelling of the same hash keeps its evidence. Matching on the hash alone,
      // whatever the verification state, locks the row before the hash is written, so a verification of the old
      // hash either lands before this and is cleared, or waits and fails its hash guard.
      this.prisma.swap.updateMany({
        where: { swapId, OR: [{ sellTxHash: null }, { sellTxHash: { not: sellTxHash } }] },
        data: {
          verificationStatus: 'PENDING',
          isAffiliateVerified: null,
          affiliateVerificationDetails: Prisma.DbNull,
          affiliateFeeAssetId: null,
          affiliateAssetUsd: null,
          actualBuyAmountCryptoBaseUnit: null,
          actualAffiliateFeeAmountCryptoBaseUnit: null,
        },
      }),
      this.prisma.swap.update({ where: { swapId }, data: { ...data, sellTxHash } }),
      this.prisma.swap.updateMany({
        where: {
          swapId,
          attributionStatus: 'ACCEPTED',
          OR: [{ acceptedSellTxKey: null }, { acceptedSellTxKey: { not: key } }],
        },
        data: {
          attributionStatus: 'PENDING',
          attributionDetails: { checked: false, reason: 'sell-tx-changed' },
          attributionResolvedAt: null,
          acceptedSellTxKey: null,
        },
      }),
      this.prisma.swap.findUniqueOrThrow({ where: { swapId } }),
    ])

    return updated
  }

  async updateSwapStatus(data: UpdateSwapStatusDto): Promise<Swap> {
    try {
      const { sellTxHash, chainId } = await this.canonicalSellTxHash(data.swapId, data.sellTxHash)

      const swap = toSwap(
        await this.writeSellTx(data.swapId, sellTxHash, chainId, {
          status: data.status,
          buyTxHash: data.buyTxHash,
          txLink: data.txLink,
          statusMessage: data.statusMessage,
          ...(isSettledStatus(data.status) && { settledAt: new Date() }),
        }),
      )

      try {
        await this.sendStatusUpdateNotification(swap)
      } catch (err) {
        logger.error(`Failed to send notification for swap ${swap.swapId}:`, err)
      }

      logger.log(`Swap status updated for swap: ${swap.swapId} (${swap.status})`)

      return swap
    } catch (error) {
      logger.error('Failed to update swap status', error)
      throw error
    }
  }

  async updateSwapTxHashes(data: {
    swapId: string
    sellTxHash?: string
    buyTxHash?: string
    txLink?: string
    statusMessage?: string
  }): Promise<Swap> {
    const { sellTxHash, chainId } = await this.canonicalSellTxHash(data.swapId, data.sellTxHash)

    const swap = toSwap(
      await this.writeSellTx(data.swapId, sellTxHash, chainId, {
        buyTxHash: data.buyTxHash,
        txLink: data.txLink,
        statusMessage: data.statusMessage,
      }),
    )

    logger.log(`Transaction details updated for swap: ${swap.swapId}`)

    return swap
  }

  private async sendStatusUpdateNotification(swap: Swap) {
    if (swap.userId === 'api') return

    const notification = buildStatusNotification(swap)
    if (!notification) return

    await this.notificationsClient.createNotification({
      ...notification,
      swapId: swap.swapId,
      userId: swap.userId,
    })
  }

  async getSwapById(swapId: string): Promise<Swap | null> {
    const prismaSwap = await this.prisma.swap.findUnique({ where: { swapId } })
    return prismaSwap ? toSwap(prismaSwap) : null
  }

  async getSwapsByUser(userId: string, options: PaginationQueryDto): Promise<PaginatedSwaps> {
    return this.paginateSwaps({ userId }, options)
  }

  async getSwapsByAccountId(accountId: string, options: PaginationQueryDto): Promise<PaginatedSwaps> {
    return this.paginateSwaps({ OR: [{ sellAccountId: accountId }, { buyAccountId: accountId }] }, options)
  }

  private async paginateSwaps(where: Prisma.SwapWhereInput, options: PaginationQueryDto): Promise<PaginatedSwaps> {
    const { limit, cursor } = options

    const rows = await this.prisma.swap.findMany({ where, ...swapCursorArgs(limit, cursor) })

    return { swaps: rows.map(toSwap), nextCursor: getNextCursor(rows, limit) }
  }

  // Externally paid swaps are tracked from registration, before any deposit hash is known
  // only what's needed to pick the due swaps, so the pending set isn't loaded whole every tick
  async getPendingTxSwapRefs(): Promise<{ swapId: string; createdAt: Date }[]> {
    return this.prisma.swap.findMany({ where: pendingTxWhere(), select: { swapId: true, createdAt: true } })
  }

  // re-checks pending, as a swap may have settled since its ref was read
  async getPendingTxSwapsByIds(swapIds: string[]): Promise<Swap[]> {
    if (swapIds.length === 0) return []

    const swaps = await this.prisma.swap.findMany({ where: { ...pendingTxWhere(), swapId: { in: swapIds } } })

    return swaps.map(toSwap)
  }

  // Never polled without a transaction, so closed here; no push, since nothing happened
  async abandonUnbroadcastSwaps(): Promise<Swap[]> {
    const where: Prisma.SwapWhereInput = {
      status: { in: ACTIVE_STATUSES },
      sellTxHash: null,
      swapperName: { notIn: getExternalPaymentSwappers() },
      createdAt: { lt: new Date(Date.now() - PENDING_TIMEOUT_MS) },
    }

    const stalled = await this.prisma.swap.findMany({ where, select: { swapId: true }, take: ABANDON_BATCH_SIZE })
    if (stalled.length === 0) return []

    // re-applying the guard leaves alone a row that moved on since the select
    const abandoned = await this.prisma.swap.updateManyAndReturn({
      where: { ...where, swapId: { in: stalled.map(({ swapId }) => swapId) } },
      data: {
        status: 'FAILED',
        statusMessage: `${ABANDONED_STATUS_PREFIX} no transaction reported within ${PENDING_TIMEOUT_MS / HOUR_MS}h of registration`,
        settledAt: new Date(),
      },
    })

    return abandoned.map(toSwap)
  }

  // claims past their deadline get their own slots, so a backlog of newer ones can't hold them beyond it
  async getPendingAttributionSwaps(): Promise<Swap[]> {
    const [newest, pastDeadline] = await Promise.all([
      this.prisma.swap.findMany({
        where: {
          attributionStatus: 'PENDING',
          OR: [
            { sellTxHash: { not: null }, quotedAt: { not: null } },
            { sellTxHash: null, status: 'FAILED' },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: ATTRIBUTION_BATCH_SIZE,
      }),
      this.prisma.swap.findMany({
        where: { attributionStatus: 'PENDING', settledAt: { lt: resolutionCutoff() } },
        orderBy: { createdAt: 'asc' },
        take: ATTRIBUTION_DEADLINE_BATCH_SIZE,
      }),
    ])

    if (newest.length === ATTRIBUTION_BATCH_SIZE || pastDeadline.length === ATTRIBUTION_DEADLINE_BATCH_SIZE) {
      logger.warn(
        `Attribution backlog fills the batch (newest ${newest.length}/${ATTRIBUTION_BATCH_SIZE}, past deadline ${pastDeadline.length}/${ATTRIBUTION_DEADLINE_BATCH_SIZE}); the rest wait for a later pass`,
      )
    }

    const unique = new Map([...newest, ...pastDeadline].map((swap) => [swap.swapId, swap]))

    return [...unique.values()].map(toSwap)
  }

  async resolveAttribution(swap: Swap): Promise<Swap> {
    const chainVerdict = await this.resolveChainVerdict(swap)
    if (!chainVerdict) return swap

    const superseded = chainVerdict.status === 'ACCEPTED' && (await this.hasPrecedingQuote(swap))
    const attribution: AttributionVerdict = superseded
      ? { status: 'DISPUTED', details: { ...chainVerdict.details, reason: 'quote-superseded' } }
      : chainVerdict

    // a repeat of the same verdict would only churn updatedAt, so only the reason is compared
    const recorded = swap.attributionDetails as AttributionDetails | null
    const sameVerdict = attribution.status === swap.attributionStatus && attribution.details.reason === recorded?.reason

    if (sameVerdict) return swap

    if (attribution.status === 'ACCEPTED') return this.acceptClaim(swap, attribution)

    return toSwap(
      await this.prisma.swap.update({
        where: { swapId: swap.swapId },
        data: {
          attributionStatus: attribution.status,
          attributionDetails: attribution.details,
          ...(attribution.status !== 'PENDING' && { attributionResolvedAt: new Date() }),
        },
      }),
    )
  }

  private async resolveChainVerdict(swap: Swap): Promise<AttributionVerdict | undefined> {
    if (!swap.sellTxHash) {
      if (swap.status === 'FAILED') return { status: 'REJECTED', details: { checked: false, reason: 'no-tx' } }
      if (!isPastResolutionDeadline(swap)) return
      return { status: 'REJECTED', details: { checked: false, reason: 'no-tx', resolvedBy: 'deadline' } }
    }

    const verdict: AttributionVerdict = swap.quotedAt
      ? resolveAttributionFromChain(
          await this.blockTimeService.lookup(swap.sellAsset.chainId, swap.sellTxHash),
          swap.quotedAt,
          { status: swap.status as SwapStatus, createdAt: swap.createdAt },
        )
      : { status: 'PENDING', details: { checked: false, reason: 'no-quoted-at' } }

    if (verdict.status !== 'PENDING' || !isPastResolutionDeadline(swap)) return verdict

    return { status: 'REJECTED', details: { ...verdict.details, checked: false, resolvedBy: 'deadline' } }
  }

  // a pre-EIP-155 transaction carries the same hash on every EVM chain, so a quote only contends with
  // quotes on its own chain; ties break on swapId so the winner is stable
  private async findPrecedingQuote(quote: {
    sellTxHash: string
    chainId: string
    quotedAt: Date
    swapId: string
  }): Promise<string | null> {
    const preceding = await this.prisma.swap.findFirst({
      where: {
        sellTxHash: quote.sellTxHash,
        sellAsset: { path: ['chainId'], equals: quote.chainId },
        OR: [{ quotedAt: { lt: quote.quotedAt } }, { quotedAt: quote.quotedAt, swapId: { lt: quote.swapId } }],
      },
      select: { swapId: true },
    })

    return preceding?.swapId ?? null
  }

  private async hasPrecedingQuote(swap: Swap): Promise<boolean> {
    if (!swap.sellTxHash || !swap.quotedAt) return false

    const preceding = await this.findPrecedingQuote({
      sellTxHash: swap.sellTxHash,
      chainId: swap.sellAsset.chainId,
      quotedAt: swap.quotedAt,
      swapId: swap.swapId,
    })

    return preceding !== null
  }

  // demotes any other accepted claim and takes the transaction's key in one step; the key is unique, so a claim
  // accepted concurrently fails this one, which stays PENDING for the next pass to contest again. The claim is
  // only taken while the swap still holds the transaction that was checked; if the poller replaced it meanwhile,
  // nothing is written and the next pass checks the new one.
  private async acceptClaim(swap: Swap, attribution: AttributionVerdict): Promise<Swap> {
    const { sellTxHash } = swap
    if (!sellTxHash) return swap

    const chainId = swap.sellAsset.chainId
    const key = acceptedSellTxKey(chainId, sellTxHash)
    const resolvedAt = new Date()

    try {
      const accepted = await this.prisma.$transaction(async (tx) => {
        // locks the row, so its hash can't change until this commits
        const { count } = await tx.swap.updateMany({
          where: { swapId: swap.swapId, sellTxHash },
          data: {
            attributionStatus: attribution.status,
            attributionDetails: attribution.details,
            attributionResolvedAt: resolvedAt,
          },
        })
        if (count === 0) return null

        await tx.swap.updateMany({
          where: {
            swapId: { not: swap.swapId },
            attributionStatus: 'ACCEPTED',
            OR: [{ sellTxHash, sellAsset: { path: ['chainId'], equals: chainId } }, { acceptedSellTxKey: key }],
          },
          data: {
            attributionStatus: 'DISPUTED',
            attributionDetails: { checked: true, reason: 'quote-superseded' },
            attributionResolvedAt: resolvedAt,
            acceptedSellTxKey: null,
          },
        })

        return tx.swap.update({ where: { swapId: swap.swapId }, data: { acceptedSellTxKey: key } })
      })

      if (!accepted) {
        logger.warn(`Swap ${swap.swapId} changed its sell transaction while ${key} was checked; contesting next pass`)
        return swap
      }

      return toSwap(accepted)
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        logger.warn(`Swap ${swap.swapId} lost the claim on ${key} to a concurrent acceptance; contesting next pass`)
        return swap
      }

      throw error
    }
  }

  // A price still missing a week after settling stops retrying and is left to the payout report
  async getMissingPriceSwaps(): Promise<Swap[]> {
    const swaps = await this.prisma.swap.findMany({
      where: {
        status: 'SUCCESS',
        settledAt: { gt: resolutionCutoff() },
        OR: [
          { sellAssetUsd: null },
          { buyAssetUsd: null },
          { affiliateAssetUsd: null, affiliateFeeAssetId: { not: null } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: MISSING_PRICE_BATCH_SIZE,
    })

    return swaps.map(toSwap)
  }

  // Fills only empty fields, and the fee price only if verification hasn't since changed the fee asset
  async fillMissingPrices(swap: Swap): Promise<number> {
    const prices = await resolveMissingPrices(swap)

    const writes = (Object.entries(prices) as [keyof typeof prices, string][]).map(([field, price]) =>
      this.prisma.swap.updateMany({
        where: {
          swapId: swap.swapId,
          [field]: null,
          ...(field === 'affiliateAssetUsd' && { affiliateFeeAssetId: swap.affiliateFeeAssetId }),
        },
        data: { [field]: price },
      }),
    )

    const results = await Promise.all(writes)

    return results.reduce((filled, { count }) => filled + count, 0)
  }

  async getPendingVerificationSwaps(): Promise<Swap[]> {
    const swaps = await this.prisma.swap.findMany({
      // a failed swap needs no transaction or verifier to close out
      where: {
        verificationStatus: 'PENDING',
        OR: [
          { status: 'SUCCESS', sellTxHash: { not: null }, swapperName: { in: VERIFIABLE_SWAPPERS } },
          { status: 'FAILED' },
        ],
      },
    })

    return swaps.map(toSwap)
  }

  async calculateReferralFees(referralCode: string, startDate?: Date, endDate?: Date): Promise<Fees> {
    logger.log(
      `Calculating referral fees for code: ${referralCode}, period: ${startDate?.toISOString()} - ${endDate?.toISOString()}`,
    )

    const fees = await this.aggregateFees({
      baseWhere: { referralCode, isAffiliateVerified: true, status: 'SUCCESS', origin: 'web' },
      startDate,
      endDate,
      calcFee: (swap) => {
        const fee = calculateFeeForSwap(swap)
        if (!fee) return null
        return { feeUsd: fee.feeUsd * REFERRER_FEE_RATE, volumeUsd: fee.volumeUsd }
      },
    })

    logger.log(
      `Referral fees for ${referralCode}\n` +
        `  period:   ${fees.periodCount} swaps, $${fees.periodVolumeUsd.toFixed(2)} volume, $${fees.periodFeesUsd.toFixed(2)} fee\n` +
        `  all-time: ${fees.allTimeCount} swaps, $${fees.allTimeFeesUsd.toFixed(2)} fee`,
    )

    return {
      swapCount: fees.periodCount,
      periodVolumeUsd: fees.periodVolumeUsd.toFixed(2),
      periodFeeUsd: fees.periodFeesUsd.toFixed(2),
      allTimeFeeUsd: fees.allTimeFeesUsd.toFixed(2),
      periodStart: startDate?.toISOString(),
      periodEnd: endDate?.toISOString(),
    }
  }

  private async aggregateFees(params: AggregateFeesParams): Promise<FeeTotals> {
    const { baseWhere, startDate, endDate, calcFee } = params

    const rows = await this.prisma.swap.findMany({ where: baseWhere })

    const isInPeriod = (createdAt: Date): boolean => {
      if (startDate && createdAt < startDate) return false
      if (endDate && createdAt > endDate) return false
      return true
    }

    let periodCount = 0
    let periodVolumeUsd = 0
    let periodFeesUsd = 0
    let allTimeCount = 0
    let allTimeFeesUsd = 0

    for (const row of rows) {
      const swap = toSwap(row)

      const result = calcFee(swap)
      if (!result) continue

      allTimeCount += 1
      allTimeFeesUsd += result.feeUsd

      if (isInPeriod(swap.createdAt)) {
        periodCount += 1
        periodVolumeUsd += result.volumeUsd
        periodFeesUsd += result.feeUsd
      }
    }

    return {
      periodCount,
      periodVolumeUsd,
      periodFeesUsd,
      allTimeCount,
      allTimeFeesUsd,
    }
  }

  async checkSwapStatus(swapId: string): Promise<SwapStatusResponse> {
    const prismaSwap = await this.prisma.swap.findUnique({ where: { swapId } })
    if (!prismaSwap) throw new NotFoundException(`Swap not found: ${swapId}`)

    const swap = toSwap(prismaSwap)

    const swapper = swappers[swap.swapperName]
    if (!swapper) throw new InternalServerErrorException(`Swapper not registered: ${swap.swapperName}`)

    const isExternal = isExternallyPaid(swap.swapperName)

    if (!swap.sellTxHash && !isExternal) throw new BadRequestException('Sell tx hash is required')

    try {
      const {
        status,
        buyTxHash,
        sellTxHash: reportedSellTxHash,
        swapperTxLink,
        message,
      } = await swapper.checkTradeStatus({
        txHash: swap.sellTxHash ?? '',
        chainId: swap.sellAsset.chainId,
        address: swap.sellAccountId,
        swap: toSwapperSwap(swap),
        stepIndex: swap.metadata.stepIndex,
        config: getSwapperConfig(),
        ...this.chainAdapterAsserts,
        fetchIsSmartContractAddressQuery: () => Promise.resolve(false),
      })

      // The provider's hash outranks one supplied at registration, which a fee bump may have replaced since
      // canonical, so the poller compares it to the stored hash like for like
      const sellTxHash = canonicalizeOptionalTxHash(
        swap.sellAsset.chainId,
        reportedSellTxHash ??
          swap.sellTxHash ??
          (isExternal ? await this.depositDetectionService.findDepositOnChain(swap) : undefined),
      )

      // A success needs a deposit to verify, so a confirmed shielded zcash swap waits on unchained rather than settling
      if (status === TxStatus.Confirmed && !sellTxHash) {
        return {
          ...resolveStalledSwap(
            'PENDING',
            swap.createdAt,
            'Confirmed by provider, waiting for deposit hash',
            isExternal,
          ),
          sellTxHash,
          buyTxHash,
          txLink: swapperTxLink,
        }
      }

      const statusMessage = Array.isArray(message) ? message[0] : message
      const swapStatus = status === TxStatus.Confirmed ? 'SUCCESS' : status === TxStatus.Failed ? 'FAILED' : 'PENDING'

      return {
        ...resolveStalledSwap(
          swapStatus,
          swap.createdAt,
          typeof statusMessage === 'string' ? statusMessage : '',
          isExternal,
        ),
        sellTxHash,
        buyTxHash,
        txLink: swapperTxLink,
      }
    } catch (error) {
      const reason = describeError(error)

      logger.error(`Failed to check swap status for ${swapId}: ${reason}`)

      return resolveStalledSwap('PENDING', swap.createdAt, `Error polling status: ${reason}`, isExternal)
    }
  }

  async verifySwap(swap: Swap): Promise<Swap> {
    if (swap.status === 'FAILED') {
      return toSwap(
        await this.prisma.swap.update({
          where: { swapId: swap.swapId },
          data: {
            verificationStatus: 'FAILED',
            isAffiliateVerified: false,
            affiliateVerificationDetails: { hasAffiliate: false, reason: 'Swap failed' },
          },
        }),
      )
    }

    const verificationResult = await this.swapVerificationService.verifySwap(swap)

    if (verificationResult.verificationStatus === 'PENDING') {
      if (!isPastResolutionDeadline(swap)) return swap

      const affiliateVerificationDetails: AffiliateVerificationDetails = {
        hasAffiliate: false,
        reason: verificationResult.noAffiliateReason ?? 'no result',
        resolvedBy: 'deadline',
      }

      return this.writeVerification(swap, {
        verificationStatus: 'FAILED',
        isAffiliateVerified: false,
        affiliateVerificationDetails,
      })
    }

    const isAffiliateVerified = verificationResult.verificationStatus === 'SUCCESS' && verificationResult.hasAffiliate

    const affiliateVerificationDetails: AffiliateVerificationDetails = isAffiliateVerified
      ? {
          hasAffiliate: true,
          affiliateBps: verificationResult.affiliateBps,
          affiliateAddress: verificationResult.affiliateAddress,
          verifiedSellAmountCryptoBaseUnit: verificationResult.verifiedSellAmountCryptoBaseUnit,
        }
      : { hasAffiliate: false, reason: verificationResult.noAffiliateReason ?? 'no result' }

    return this.writeVerification(swap, {
      verificationStatus: verificationResult.verificationStatus,
      isAffiliateVerified,
      affiliateFeeAssetId: verificationResult.actualAffiliateFeeAssetId,
      affiliateAssetUsd: verificationResult.actualAffiliateFeeUsd,
      affiliateVerificationDetails,
      actualBuyAmountCryptoBaseUnit: verificationResult.actualBuyAmountCryptoBaseUnit,
      actualAffiliateFeeAmountCryptoBaseUnit: verificationResult.actualAffiliateFeeAmountCryptoBaseUnit,
    })
  }

  // a result only stands for the transaction it checked; if the swap moved to another meanwhile, the next pass checks it
  private async writeVerification(swap: Swap, data: Prisma.SwapUpdateManyMutationInput): Promise<Swap> {
    const { count } = await this.prisma.swap.updateMany({
      where: { swapId: swap.swapId, sellTxHash: swap.sellTxHash ?? null },
      data,
    })

    if (count === 0) {
      logger.warn(`Swap ${swap.swapId} changed its sell transaction while it was verified; verifying next pass`)
      return swap
    }

    return toSwap(await this.prisma.swap.findUniqueOrThrow({ where: { swapId: swap.swapId } }))
  }
}
