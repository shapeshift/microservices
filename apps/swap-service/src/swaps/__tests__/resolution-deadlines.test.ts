import { SwapsService } from '../swaps.service'
import type { Swap } from '../types'
import { getExternalPaymentSwappers } from '../utils'

// unchained-client is ESM; ts-jest can't transform it and nothing here uses it.
jest.mock('@shapeshiftoss/unchained-client', () => ({ TxStatus: {} }))

// contracts reaches lodash-es, which is ESM for the same reason, and only the block time lookup needs it.
jest.mock('@shapeshiftoss/contracts', () => ({ viemClientByChainId: {} }))

process.env.NOTIFICATIONS_SERVICE_URL ??= 'http://notifications.test'
process.env.USER_SERVICE_URL ??= 'http://user.test'
process.env.SERVICE_API_KEY ??= 'test-api-key'

const DAY = 24 * 60 * 60 * 1000

const buildService = (verifierResult: Record<string, unknown> = {}, storedSellTxHash?: string | null) => {
  const updates: { swapId: string; data: Record<string, unknown> }[] = []
  const lookups: string[] = []

  const prisma = {
    swap: {
      update: (args: { where: { swapId: string }; data: Record<string, unknown> }) => {
        updates.push({ swapId: args.where.swapId, data: args.data })
        return Promise.resolve({ ...args.data, swapId: args.where.swapId })
      },
      // the row holds the checked hash unless a test says otherwise
      updateMany: (args: { where: { swapId: string; sellTxHash: string | null }; data: Record<string, unknown> }) => {
        if (storedSellTxHash !== undefined && storedSellTxHash !== args.where.sellTxHash) {
          return Promise.resolve({ count: 0 })
        }
        updates.push({ swapId: args.where.swapId, data: args.data })
        return Promise.resolve({ count: 1 })
      },
      findUniqueOrThrow: (args: { where: { swapId: string } }) => Promise.resolve({ swapId: args.where.swapId }),
    },
  }

  const verification = {
    verifySwap: () => Promise.resolve({ hasAffiliate: false, ...verifierResult }),
  }

  const blockTime = {
    lookup: (_chainId: string, txHash: string) => {
      lookups.push(txHash)
      return Promise.resolve({ unavailable: 'error' })
    },
  }

  const stub = {} as never
  const service = new SwapsService(
    prisma as never,
    verification as never,
    stub,
    stub,
    stub,
    stub,
    stub,
    stub,
    stub,
    stub,
    stub,
    stub,
    blockTime as never,
    stub,
  )

  return { service, updates, lookups }
}

const swapOf = (overrides: Partial<Swap> = {}): Swap =>
  ({
    swapId: 'swap-1',
    sellTxHash: '0xtx',
    sellAsset: { chainId: 'eip155:1' },
    quotedAt: new Date(Date.now() - 9 * DAY),
    status: 'SUCCESS',
    createdAt: new Date(),
    settledAt: null,
    attributionStatus: 'PENDING',
    attributionDetails: null,
    verificationStatus: 'PENDING',
    ...overrides,
  }) as unknown as Swap

describe('verification deadline', () => {
  const pending = { verificationStatus: 'PENDING', noAffiliateReason: 'No request data returned from Relay API' }

  it('keeps retrying a verifier that cannot answer yet', async () => {
    const { service, updates } = buildService(pending)

    await service.verifySwap(swapOf({ settledAt: new Date(Date.now() - 6 * DAY) }))

    expect(updates).toEqual([])
  })

  it('fails verification once the deadline passes, recording why', async () => {
    const { service, updates } = buildService(pending)

    await service.verifySwap(swapOf({ settledAt: new Date(Date.now() - 8 * DAY) }))

    expect(updates).toEqual([
      {
        swapId: 'swap-1',
        data: {
          verificationStatus: 'FAILED',
          isAffiliateVerified: false,
          affiliateVerificationDetails: {
            hasAffiliate: false,
            reason: 'No request data returned from Relay API',
            resolvedBy: 'deadline',
          },
        },
      },
    ])
  })

  it('counts the verification deadline from settlement', async () => {
    const { service, updates } = buildService(pending)

    await service.verifySwap(
      swapOf({ createdAt: new Date(Date.now() - 10 * DAY), settledAt: new Date(Date.now() - 2 * DAY) }),
    )

    expect(updates).toEqual([])
  })
})

describe('verification result', () => {
  it('records why a verified swap carries no affiliate fee', async () => {
    const { service, updates } = buildService({
      verificationStatus: 'SUCCESS',
      noAffiliateReason: 'Relay quoted a 0 app fee and collected none',
    })

    await service.verifySwap(swapOf())

    expect(updates[0].data).toMatchObject({
      verificationStatus: 'SUCCESS',
      isAffiliateVerified: false,
      affiliateVerificationDetails: { hasAffiliate: false, reason: 'Relay quoted a 0 app fee and collected none' },
    })
  })

  it('records why a failed swap carries no affiliate fee without calling a verifier', async () => {
    const { service, updates } = buildService({ verificationStatus: 'SUCCESS', hasAffiliate: true })

    await service.verifySwap(swapOf({ status: 'FAILED' }))

    expect(updates[0].data).toEqual({
      verificationStatus: 'FAILED',
      isAffiliateVerified: false,
      affiliateVerificationDetails: { hasAffiliate: false, reason: 'Swap failed' },
    })
  })

  it('is not recorded once the swap holds another sell transaction', async () => {
    const { service, updates } = buildService(
      { verificationStatus: 'SUCCESS', hasAffiliate: true, affiliateBps: 40 },
      `0x${'cd'.repeat(32)}`,
    )

    await service.verifySwap(swapOf())

    expect(updates).toEqual([])
  })

  it('records the verified fee details of a swap with an affiliate', async () => {
    const { service, updates } = buildService({
      verificationStatus: 'SUCCESS',
      hasAffiliate: true,
      affiliateBps: 40,
      affiliateAddress: '0xtreasury',
      verifiedSellAmountCryptoBaseUnit: '100',
    })

    await service.verifySwap(swapOf())

    expect(updates[0].data.affiliateVerificationDetails).toEqual({
      hasAffiliate: true,
      affiliateBps: 40,
      affiliateAddress: '0xtreasury',
      verifiedSellAmountCryptoBaseUnit: '100',
    })
  })
})

describe('pending verification query', () => {
  it('selects settled swaps of verifiable swappers and every failed swap', async () => {
    const findMany = jest.fn().mockResolvedValue([])
    const stub = {} as never
    const service = new SwapsService(
      { swap: { findMany } } as never,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
    )

    await service.getPendingVerificationSwaps()

    expect(findMany).toHaveBeenCalledWith({
      where: {
        verificationStatus: 'PENDING',
        OR: [
          {
            status: 'SUCCESS',
            sellTxHash: { not: null },
            swapperName: {
              in: expect.arrayContaining([
                'Relay',
                'THORChain',
                'MAYAChain',
                'NEAR Intents',
                'Arbitrum Bridge',
              ]) as unknown,
            },
          },
          { status: 'FAILED' },
        ],
      },
    })
  })
})

describe('attribution deadline', () => {
  it('closes out a settled claim the chain still cannot answer for once the deadline passes', async () => {
    const { service, updates } = buildService()

    await service.resolveAttribution(swapOf({ settledAt: new Date(Date.now() - 8 * DAY) }))

    expect(updates[0].data).toMatchObject({
      attributionStatus: 'REJECTED',
      attributionDetails: { checked: false, reason: 'error', resolvedBy: 'deadline' },
    })
  })

  it('keeps a settled claim pending inside the deadline', async () => {
    const { service, updates } = buildService()

    await service.resolveAttribution(swapOf({ settledAt: new Date(Date.now() - 6 * DAY) }))

    expect(updates[0].data).toMatchObject({ attributionStatus: 'PENDING' })
  })

  it('closes out a claim with no quote time at the deadline without a chain lookup', async () => {
    const { service, updates, lookups } = buildService()

    await service.resolveAttribution(swapOf({ quotedAt: null, settledAt: new Date(Date.now() - 8 * DAY) }))

    expect(lookups).toEqual([])
    expect(updates[0].data).toMatchObject({
      attributionStatus: 'REJECTED',
      attributionDetails: { checked: false, reason: 'no-quoted-at', resolvedBy: 'deadline' },
    })
  })
})

describe('attribution for a swap with no transaction', () => {
  it('rejects a failed swap that never had a transaction, without a chain lookup', async () => {
    const { service, updates, lookups } = buildService()

    await service.resolveAttribution(swapOf({ sellTxHash: null, quotedAt: null, status: 'FAILED' }))

    expect(lookups).toEqual([])
    expect(updates).toHaveLength(1)
    expect(updates[0]).toMatchObject({
      swapId: 'swap-1',
      data: { attributionStatus: 'REJECTED', attributionDetails: { checked: false, reason: 'no-tx' } },
    })
  })

  it('leaves a live swap without a transaction alone', async () => {
    const { service, updates } = buildService()

    await service.resolveAttribution(swapOf({ sellTxHash: null, status: 'PENDING' }))

    expect(updates).toEqual([])
  })

  it('closes out a settled swap without a transaction once the deadline passes', async () => {
    const { service, updates, lookups } = buildService()

    await service.resolveAttribution(
      swapOf({ sellTxHash: null, status: 'SUCCESS', settledAt: new Date(Date.now() - 8 * DAY) }),
    )

    expect(lookups).toEqual([])
    expect(updates[0].data).toMatchObject({
      attributionStatus: 'REJECTED',
      attributionDetails: { checked: false, reason: 'no-tx', resolvedBy: 'deadline' },
    })
  })
})

describe('polling queries and writes', () => {
  const build = (prisma: Record<string, unknown>) => {
    const stub = {} as never
    return new SwapsService(
      { swap: prisma, $transaction: (operations: Promise<unknown>[]) => Promise.all(operations) } as never,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
      stub,
    )
  }

  it('writes each price only into a field still empty, and the fee price only for its asset', async () => {
    const writes: { where: Record<string, unknown>; data: Record<string, unknown> }[] = []
    const service = build({
      updateMany: (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        writes.push(args)
        return Promise.resolve({ count: 1 })
      },
    })

    const swap = swapOf({
      createdAt: new Date(),
      sellAsset: { assetId: 'eip155:1/slip44:60', chainId: 'eip155:1' },
      buyAsset: { assetId: 'eip155:1/erc20:0xusdc' },
      affiliateFeeAssetId: 'eip155:8453/slip44:60',
      sellAssetUsd: null,
      buyAssetUsd: '1',
      affiliateAssetUsd: null,
    } as unknown as Partial<Swap>)

    const pricing = jest.requireMock<{ getAssetPriceUsdAt: jest.Mock }>('../../utils/pricing')
    pricing.getAssetPriceUsdAt.mockResolvedValue(2500)

    await expect(service.fillMissingPrices(swap)).resolves.toBe(2)
    expect(writes).toEqual([
      { where: { swapId: 'swap-1', sellAssetUsd: null }, data: { sellAssetUsd: '2500' } },
      {
        where: { swapId: 'swap-1', affiliateAssetUsd: null, affiliateFeeAssetId: 'eip155:8453/slip44:60' },
        data: { affiliateAssetUsd: '2500' },
      },
    ])
  })

  it('takes the newest pending attribution and the claims past their deadline, once each', async () => {
    const queries: Record<'asc' | 'desc', { where: Record<string, unknown>; take: number }> = {} as never
    const service = build({
      findMany: (args: { where: Record<string, unknown>; orderBy: { createdAt: 'asc' | 'desc' }; take: number }) => {
        queries[args.orderBy.createdAt] = { where: args.where, take: args.take }
        return Promise.resolve(
          args.orderBy.createdAt === 'desc'
            ? [{ swapId: 'new-1' }, { swapId: 'mid' }]
            : [{ swapId: 'old-1' }, { swapId: 'mid' }],
        )
      },
    })

    const swaps = await service.getPendingAttributionSwaps()

    expect(swaps.map((swap) => swap.swapId)).toEqual(['new-1', 'mid', 'old-1'])
    expect(queries.desc.take + queries.asc.take).toBe(200)
    expect(queries.desc.where).toMatchObject({
      OR: [
        { sellTxHash: { not: null }, quotedAt: { not: null } },
        { sellTxHash: null, status: 'FAILED' },
      ],
    })
    expect(queries.asc.where).not.toHaveProperty('sellTxHash')
    const { settledAt } = queries.asc.where as { settledAt: { lt: Date } }
    expect(Date.now() - settledAt.lt.getTime()).toBeGreaterThanOrEqual(7 * DAY - 1000)
  })

  it('abandons non-deposit swaps that never reported a transaction for 24h', async () => {
    const finds: Record<string, unknown>[] = []
    let write: { where: Record<string, unknown>; data: Record<string, unknown> } | undefined
    const service = build({
      findMany: (args: { where: Record<string, unknown> }) => {
        finds.push(args.where)
        return Promise.resolve([{ swapId: 'stalled-1' }, { swapId: 'stalled-2' }])
      },
      // a row that moved on since the select fails the re-applied guard, so only one comes back
      updateManyAndReturn: (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        write = args
        return Promise.resolve([{ swapId: 'stalled-1' }])
      },
    })

    const abandoned = await service.abandonUnbroadcastSwaps()

    expect(finds[0]).toMatchObject({
      status: { in: ['IDLE', 'PENDING'] },
      sellTxHash: null,
      swapperName: { notIn: getExternalPaymentSwappers() },
    })
    expect(Date.now() - (finds[0].createdAt as { lt: Date }).lt.getTime()).toBeGreaterThanOrEqual(
      24 * 60 * 60 * 1000 - 1000,
    )
    expect(write?.where).toMatchObject({ ...finds[0], swapId: { in: ['stalled-1', 'stalled-2'] } })
    expect(write?.data).toMatchObject({ status: 'FAILED', settledAt: expect.any(Date) as Date })
    expect(abandoned.map((swap) => swap.swapId)).toEqual(['stalled-1'])
  })

  it('stores a reported sell hash in the canonical spelling for the swap chain', async () => {
    const writes: Record<string, unknown>[] = []
    const service = build({
      findUnique: () => Promise.resolve({ sellAsset: { chainId: 'cosmos:thorchain-1' } }),
      update: (args: { where: { swapId: string }; data: Record<string, unknown> }) => {
        writes.push(args.data)
        return Promise.resolve({ ...args.data, swapId: args.where.swapId })
      },
      updateMany: () => Promise.resolve({ count: 0 }),
      findUniqueOrThrow: () => Promise.resolve({ swapId: 'swap-1' }),
    })

    await service.updateSwapTxHashes({ swapId: 'swap-1', sellTxHash: `0x${'ab'.repeat(32)}` })

    expect(writes[0]).toMatchObject({ sellTxHash: 'AB'.repeat(32) })
  })

  it('stamps settledAt when a swap settles, and only then', async () => {
    const writes: Record<string, unknown>[] = []
    const service = build({
      update: (args: { where: { swapId: string }; data: Record<string, unknown> }) => {
        writes.push(args.data)
        return Promise.resolve({ ...args.data, swapId: args.where.swapId })
      },
    })
    jest
      .spyOn(
        service as unknown as { sendStatusUpdateNotification: () => Promise<void> },
        'sendStatusUpdateNotification',
      )
      .mockResolvedValue()

    await service.updateSwapStatus({ swapId: 'swap-1', status: 'SUCCESS' })
    await service.updateSwapStatus({ swapId: 'swap-1', status: 'PENDING' })

    expect(writes[0].settledAt).toBeInstanceOf(Date)
    expect(writes[1]).not.toHaveProperty('settledAt')
  })
})
