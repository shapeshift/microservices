import { config } from 'dotenv'
import { z } from 'zod'

config()

const schema = z.object({
  // Runtime
  ALLOWED_ORIGINS: z.string().min(1).optional(),
  PORT: z.string().min(1).optional(),

  // Security
  SIWE_JWT_SECRET: z.string().min(1),
  SIWE_ALLOWED_ORIGINS: z
    .string()
    .min(1)
    .transform((value) => value.split(',').map((origin) => origin.trim()))
    .refine(
      (origins) =>
        origins.every((origin) => {
          try {
            const url = new URL(origin)
            return (
              origin === url.origin &&
              !url.username &&
              !url.password &&
              (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost'))
            )
          } catch {
            return false
          }
        }),
      'SIWE_ALLOWED_ORIGINS must contain exact HTTPS origins (HTTP localhost is allowed)',
    ),
  ACCOUNT_AUTH_SECRET: z.string().min(32),
  ACCOUNT_DASHBOARD_URL: z
    .string()
    .url()
    .default('https://dashboard.affiliate.shapeshift.com')
    .transform((value) => value.replace(/\/+$/, '')),
  ACCOUNT_LINKS_IN_LOGS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  SERVICE_API_KEY: z.string().min(1),

  // API Keys
  VITE_BEBOP_API_KEY: z.string().min(1),
  VITE_NEAR_INTENTS_API_KEY: z.string().min(1),
  VITE_CHAINFLIP_API_KEY: z.string().min(1),
  VITE_RELAY_API_KEY: z.string().min(1),

  // Database
  DATABASE_URL: z.string().min(1),

  // Shapeshift-hosted APIs
  SHAPESHIFT_API_PREFIX: z.enum(['api', 'dev-api']).default('api'),
})

const result = schema.safeParse(process.env)
if (!result.success) throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`)

const apiPrefix = result.data.SHAPESHIFT_API_PREFIX
const httpUrl = (subdomain: string) => `https://${apiPrefix}.${subdomain}.shapeshift.com`
const wsUrl = (subdomain: string) => `wss://${apiPrefix}.${subdomain}.shapeshift.com`
const proxyUrl = (path: string) => `${httpUrl('proxy')}/api/v1/${path}`

export const env = Object.freeze({
  ...result.data,
  VITE_UNCHAINED_ETHEREUM_HTTP_URL: httpUrl('ethereum'),
  VITE_UNCHAINED_ETHEREUM_WS_URL: wsUrl('ethereum'),
  VITE_UNCHAINED_AVALANCHE_HTTP_URL: httpUrl('avalanche'),
  VITE_UNCHAINED_AVALANCHE_WS_URL: wsUrl('avalanche'),
  VITE_UNCHAINED_OPTIMISM_HTTP_URL: httpUrl('optimism'),
  VITE_UNCHAINED_OPTIMISM_WS_URL: wsUrl('optimism'),
  VITE_UNCHAINED_BNBSMARTCHAIN_HTTP_URL: httpUrl('bnbsmartchain'),
  VITE_UNCHAINED_BNBSMARTCHAIN_WS_URL: wsUrl('bnbsmartchain'),
  VITE_UNCHAINED_POLYGON_HTTP_URL: httpUrl('polygon'),
  VITE_UNCHAINED_POLYGON_WS_URL: wsUrl('polygon'),
  VITE_UNCHAINED_GNOSIS_HTTP_URL: httpUrl('gnosis'),
  VITE_UNCHAINED_GNOSIS_WS_URL: wsUrl('gnosis'),
  VITE_UNCHAINED_ARBITRUM_HTTP_URL: httpUrl('arbitrum'),
  VITE_UNCHAINED_ARBITRUM_WS_URL: wsUrl('arbitrum'),
  VITE_UNCHAINED_BASE_HTTP_URL: httpUrl('base'),
  VITE_UNCHAINED_BASE_WS_URL: wsUrl('base'),
  VITE_UNCHAINED_BITCOIN_HTTP_URL: httpUrl('bitcoin'),
  VITE_UNCHAINED_BITCOIN_WS_URL: wsUrl('bitcoin'),
  VITE_UNCHAINED_DOGECOIN_HTTP_URL: httpUrl('dogecoin'),
  VITE_UNCHAINED_DOGECOIN_WS_URL: wsUrl('dogecoin'),
  VITE_UNCHAINED_LITECOIN_HTTP_URL: httpUrl('litecoin'),
  VITE_UNCHAINED_LITECOIN_WS_URL: wsUrl('litecoin'),
  VITE_UNCHAINED_BITCOINCASH_HTTP_URL: httpUrl('bitcoincash'),
  VITE_UNCHAINED_BITCOINCASH_WS_URL: wsUrl('bitcoincash'),
  VITE_UNCHAINED_COSMOS_HTTP_URL: httpUrl('cosmos'),
  VITE_UNCHAINED_COSMOS_WS_URL: wsUrl('cosmos'),
  VITE_UNCHAINED_THORCHAIN_HTTP_URL: httpUrl('thorchain'),
  VITE_UNCHAINED_THORCHAIN_WS_URL: wsUrl('thorchain'),
  VITE_UNCHAINED_THORCHAIN_V1_HTTP_URL: httpUrl('thorchain-v1'),
  VITE_UNCHAINED_MAYACHAIN_HTTP_URL: httpUrl('mayachain'),
  VITE_UNCHAINED_MAYACHAIN_WS_URL: wsUrl('mayachain'),
  VITE_UNCHAINED_SOLANA_HTTP_URL: httpUrl('solana'),
  VITE_UNCHAINED_SOLANA_WS_URL: wsUrl('solana'),
  VITE_UNCHAINED_ZCASH_HTTP_URL: httpUrl('zcash'),
  VITE_UNCHAINED_ZCASH_WS_URL: wsUrl('zcash'),
  VITE_ETHEREUM_NODE_URL: `${httpUrl('ethereum')}/api/v1/jsonrpc`,
  VITE_AVALANCHE_NODE_URL: `${httpUrl('avalanche')}/api/v1/jsonrpc`,
  VITE_OPTIMISM_NODE_URL: `${httpUrl('optimism')}/api/v1/jsonrpc`,
  VITE_BNBSMARTCHAIN_NODE_URL: `${httpUrl('bnbsmartchain')}/api/v1/jsonrpc`,
  VITE_POLYGON_NODE_URL: `${httpUrl('polygon')}/api/v1/jsonrpc`,
  VITE_GNOSIS_NODE_URL: `${httpUrl('gnosis')}/api/v1/jsonrpc`,
  VITE_ARBITRUM_NODE_URL: `${httpUrl('arbitrum')}/api/v1/jsonrpc`,
  VITE_BASE_NODE_URL: `${httpUrl('base')}/api/v1/jsonrpc`,
  VITE_SOLANA_NODE_URL: `${httpUrl('solana')}/api/v1/jsonrpc`,
  VITE_THORCHAIN_NODE_URL: `${httpUrl('thorchain')}/lcd`,
  VITE_MAYACHAIN_NODE_URL: `${httpUrl('mayachain')}/lcd`,
  VITE_THORCHAIN_MIDGARD_URL: `${httpUrl('thorchain')}/midgard/v2`,
  VITE_MAYACHAIN_MIDGARD_URL: `${httpUrl('mayachain')}/midgard/v2`,
  VITE_ARC_NODE_URL: 'https://rpc.mainnet.arc.io',
  VITE_BOB_NODE_URL: 'https://rpc.gobob.xyz',
  VITE_CELO_NODE_URL: 'https://forno.celo.org',
  VITE_CRONOS_NODE_URL: 'https://evm.cronos.org',
  VITE_ELYSIUM_NODE_URL: 'https://rpc.elysium.kinetiq.xyz',
  VITE_HYPEREVM_NODE_URL: 'https://rpc.hyperliquid.xyz/evm',
  VITE_INK_NODE_URL: 'https://rpc-gel.inkonchain.com',
  VITE_KATANA_NODE_URL: 'https://rpc.katana.network',
  VITE_MANTLE_NODE_URL: 'https://rpc.mantle.xyz',
  VITE_MEGAETH_NODE_URL: 'https://mainnet.megaeth.com/rpc',
  VITE_MONAD_NODE_URL: 'https://rpc.monad.xyz',
  VITE_NEAR_NODE_URLS: 'https://rpc.fastnear.com,https://near.drpc.org,https://rpc.mainnet.near.org',
  VITE_PLASMA_NODE_URL: 'https://rpc.plasma.to',
  VITE_ROBINHOOD_NODE_URL: 'https://rpc.mainnet.chain.robinhood.com',
  VITE_SEI_NODE_URL: 'https://evm-rpc.sei-apis.com',
  VITE_SONIC_NODE_URL: 'https://rpc.soniclabs.com',
  VITE_STARKNET_NODE_URL: 'https://starknet-rpc.publicnode.com',
  VITE_SUI_NODE_URL: 'https://fullnode.mainnet.sui.io',
  VITE_TON_NODE_URL: 'https://toncenter.com/api/v2/jsonRPC',
  VITE_TRON_NODE_URL: 'https://api.trongrid.io',
  VITE_UNICHAIN_NODE_URL: 'https://mainnet.unichain.org',
  VITE_APTOS_INDEXER_URL: 'https://api.mainnet.aptoslabs.com',
  VITE_APTOS_NODE_URL: 'https://fullnode.mainnet.aptoslabs.com',
  VITE_ACROSS_API_URL: proxyUrl('across'),
  VITE_CHAINFLIP_API_URL: 'https://chainflip-broker.io',
  VITE_CHAINFLIP_EXPLORER_URL: 'https://explorer-service-processor.chainflip.io/graphql',
  VITE_COWSWAP_BASE_URL: 'https://api.cow.fi',
  VITE_DEBRIDGE_API_URL: '',
  VITE_FYND_BASE_URL: proxyUrl('fynd'),
  VITE_KYBER_BASE_URL: proxyUrl('kyber'),
  VITE_NEAR_FAST_API_URL: 'https://api.fastnear.com',
  VITE_PORTALS_BASE_URL: proxyUrl('portals'),
  VITE_RELAY_API_URL: 'https://api.relay.link',
  VITE_SYMBIOSIS_API_URL: proxyUrl('symbiosis'),
  VITE_ZRX_BASE_URL: proxyUrl('zrx'),
})

export type Env = typeof env
