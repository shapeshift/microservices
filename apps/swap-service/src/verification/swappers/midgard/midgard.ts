import { firstValueFrom } from 'rxjs'

import type { SwapVerificationResult } from '@shapeshift/shared-types'
import { CHAIN_NAMESPACE, fromAssetId, mayachainAssetId, thorchainAssetId } from '@shapeshiftoss/caip'
import { bnOrZero } from '@shapeshiftoss/chain-adapters'
import {
  assetIdToMayaPoolAssetId,
  assetIdToThorPoolAssetId,
  MAYACHAIN_AFFILIATE_NAME,
  mayaPoolAssetIdToAssetId,
  THORCHAIN_AFFILIATE_NAME,
  thorPoolAssetIdToAssetId,
} from '@shapeshiftoss/swapper'

import { env } from '../../../env'
import type { Swap } from '../../../swaps/types'
import { accountAddress, isSellAmountWithinTolerance } from '../../binding'
import type { Verifier } from '../../types'
import { noAffiliateResult } from '../../utils'

import type { MidgardAction, MidgardActionsResponse, MidgardCoin, MidgardConfig } from './types'

const MIDGARD_PRECISION = 8

// Midgard reports every coin in 1e8 except the native coin, which keeps its own precision
const toNativePrecision = (coin: MidgardCoin, precision: number, config: MidgardConfig): string => {
  const isNativeAsset = coin.asset.toUpperCase() === config.nativeAsset.asset
  const midgardPrecision = isNativeAsset ? config.nativeAsset.precision : MIDGARD_PRECISION

  return bnOrZero(coin.amount)
    .shiftedBy(precision - midgardPrecision)
    .toFixed(0, 1)
}

// BCH memos and outbounds drop the cashaddr prefix
const normalizeAddress = (address: string): string => address.toLowerCase().replace(/^(bitcoincash|bchtest):/, '')

// Midgard finds an action by hash alone, so the action has to be shown to be this swap's before its fee counts
const checkSwapBinding = (
  swap: Swap,
  sellIns: MidgardAction['in'],
  destinationAddress: string,
  config: MidgardConfig,
): SwapVerificationResult | undefined => {
  // a UTXO sell account is an xpub and Midgard names a single input address, so only the rest is compared there
  const isUtxoSell = fromAssetId(swap.sellAsset.assetId).chainNamespace === CHAIN_NAMESPACE.Utxo

  if (!isUtxoSell) {
    const sellAddress = normalizeAddress(accountAddress(swap.sellAccountId))
    if (sellIns.some(({ address }) => normalizeAddress(address) !== sellAddress)) {
      return noAffiliateResult('FAILED', 'Midgard inbound was not sent from the swap sell account')
    }
  }

  if (normalizeAddress(destinationAddress) !== normalizeAddress(swap.receiveAddress)) {
    return noAffiliateResult('FAILED', 'Midgard memo destination is not the swap receive address')
  }

  const sellCoins = sellIns.map(({ coins }) => coins[0])
  if (sellCoins.some((coin) => !coin)) return noAffiliateResult('FAILED', 'Midgard inbound carries no coin')

  // a sell asset with no pool is swapped by an aggregator into a pool asset on its chain before the deposit, so the
  // inbound carries that asset and amount rather than the swap's
  const isLongtailSell = !config.toPoolAsset(swap.sellAsset.assetId)

  for (const { asset } of sellCoins) {
    const assetId = config.toAssetId(asset)
    if (!assetId) return noAffiliateResult('PENDING', `Midgard inbound asset ${asset} has no known asset id`)

    if (isLongtailSell) {
      if (fromAssetId(assetId).chainId !== swap.sellAsset.chainId) {
        return noAffiliateResult('FAILED', 'Midgard inbound is not on the swap sell chain')
      }
      continue
    }

    if (assetId.toLowerCase() !== swap.sellAsset.assetId.toLowerCase()) {
      return noAffiliateResult('FAILED', 'Midgard inbound asset is not the swap sell asset')
    }
  }

  if (isLongtailSell) return

  // a partially filled streaming swap splits the deposit between its swap and refund actions
  const deposited = sellCoins
    .reduce((total, coin) => total.plus(toNativePrecision(coin, swap.sellAsset.precision, config)), bnOrZero(0))
    .toFixed(0)

  if (!isSellAmountWithinTolerance(swap.sellAmountCryptoBaseUnit, deposited)) {
    return noAffiliateResult(
      'FAILED',
      `Midgard inbound of ${deposited} differs from the swap's sell amount of ${swap.sellAmountCryptoBaseUnit}`,
    )
  }
}

const midgardVerifier =
  (config: MidgardConfig): Verifier =>
  async (swap, { http }) => {
    const txHash = swap.sellTxHash?.replace(/^0x/, '')
    if (!txHash) return noAffiliateResult('FAILED', 'Missing sell txHash')

    const { data } = await firstValueFrom(
      http.get<MidgardActionsResponse>(`${config.midgardUrl}/actions?txid=${txHash}`),
    )

    const isSellTx = ({ txID }: MidgardAction['in'][number]) => txID.toUpperCase() === txHash.toUpperCase()

    const matches = data.actions.flatMap((action) => {
      const sellIn = action.in.find(isSellTx)
      return sellIn ? [{ action, sellIn }] : []
    })
    if (!matches.length) return noAffiliateResult('PENDING', 'No action found in Midgard')

    // a partially filled streaming swap also has a refund action for the unfilled part
    const match = matches.find(({ action }) => action.type === 'swap')
    if (!match) return noAffiliateResult('FAILED', 'Invalid swap action type')

    const { action, sellIn } = match
    if (action.status === 'pending') return noAffiliateResult('PENDING', 'Swap action still pending')
    if (action.status === 'failed') return noAffiliateResult('FAILED', 'Swap action failed')

    const swapMetadata = action.metadata.swap
    if (!swapMetadata) return noAffiliateResult('FAILED', 'No swap metadata found')

    // memo format: =:ASSET:DESTADDR[/REFUNDADDR]:LIM/INTERVAL/QUANTITY:AFFILIATE:FEE
    const destinationAddress = swapMetadata.memo.split(':')[2]?.split('/')[0]?.toLowerCase()
    if (!destinationAddress) return noAffiliateResult('FAILED', 'Could not parse destination address from memo')

    const unbound = checkSwapBinding(
      swap,
      matches.map(({ sellIn }) => sellIn),
      destinationAddress,
      config,
    )
    if (unbound) return unbound

    // an outbound can be split across vaults, and a partial refund in the sell coin can go to the same address
    const buyOuts = action.out.filter(
      (out) =>
        !out.affiliate &&
        out.address.toLowerCase() === destinationAddress &&
        out.coins[0]?.asset !== sellIn.coins[0]?.asset,
    )
    if (!buyOuts.length) return noAffiliateResult('FAILED', 'No outbound matching memo destination')

    const buyAmount = buyOuts.reduce(
      (total, out) => total.plus(toNativePrecision(out.coins[0], swap.buyAsset.precision, config)),
      bnOrZero(0),
    )

    const amounts = {
      verifiedSellAmountCryptoBaseUnit: toNativePrecision(sellIn.coins[0], swap.sellAsset.precision, config),
      actualBuyAmountCryptoBaseUnit: buyAmount.toFixed(0),
    }

    if (swapMetadata.affiliateAddress.toLowerCase() !== config.affiliate) {
      return noAffiliateResult('SUCCESS', 'Midgard memo names no ShapeShift affiliate', amounts)
    }

    const affiliateCoins = action.out.filter((out) => out.affiliate).flatMap((out) => out.coins)

    // affiliates are paid in the native coin, so a payout in any other coin can't be valued
    if (affiliateCoins.some((coin) => coin.asset.toUpperCase() !== config.nativeAsset.asset)) {
      return noAffiliateResult('PENDING', `Midgard affiliate payout is not in ${config.nativeAsset.asset}`)
    }

    const feeAmount = affiliateCoins.reduce((total, coin) => total.plus(bnOrZero(coin.amount)), bnOrZero(0))

    if (feeAmount.isZero()) {
      return noAffiliateResult('SUCCESS', 'Midgard action paid the ShapeShift affiliate nothing', amounts)
    }

    return {
      verificationStatus: 'SUCCESS',
      hasAffiliate: true,
      affiliateBps: Number(swapMetadata.affiliateFee),
      affiliateAddress: config.affiliate,
      ...amounts,
      actualAffiliateFeeAmountCryptoBaseUnit: feeAmount.toFixed(0),
      actualAffiliateFeeAssetId: config.nativeAsset.assetId,
    }
  }

export const verifyThorchain = midgardVerifier({
  midgardUrl: env.VITE_THORCHAIN_MIDGARD_URL,
  affiliate: THORCHAIN_AFFILIATE_NAME,
  nativeAsset: { asset: 'THOR.RUNE', assetId: thorchainAssetId, precision: 8 },
  toAssetId: thorPoolAssetIdToAssetId,
  toPoolAsset: (assetId) => assetIdToThorPoolAssetId({ assetId }),
})

export const verifyMayachain = midgardVerifier({
  midgardUrl: env.VITE_MAYACHAIN_MIDGARD_URL,
  affiliate: MAYACHAIN_AFFILIATE_NAME,
  nativeAsset: { asset: 'MAYA.CACAO', assetId: mayachainAssetId, precision: 10 },
  toAssetId: mayaPoolAssetIdToAssetId,
  toPoolAsset: (assetId) => assetIdToMayaPoolAssetId({ assetId }),
})
