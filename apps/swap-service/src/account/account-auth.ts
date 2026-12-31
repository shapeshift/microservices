import { betterAuth } from 'better-auth'
import { prismaAdapter } from 'better-auth/adapters/prisma'
import { bearer, magicLink } from 'better-auth/plugins'

import { env } from '../env'
import type { PrismaService } from '../prisma/prisma.service'

import type { AccountEmailService } from './account-email.service'

export const ACCOUNT_AUTH = Symbol('ACCOUNT_AUTH')

// Used through auth.api from our own controller, never mounted as a handler, so every route stays behind ApiKeyGuard.
export const createAccountAuth = (prisma: PrismaService, email: AccountEmailService) =>
  betterAuth({
    secret: env.ACCOUNT_AUTH_SECRET,
    baseURL: 'http://localhost',
    telemetry: { enabled: false },
    database: prismaAdapter(prisma, { provider: 'postgresql', transaction: true }),
    user: { modelName: 'partnerUser' },
    session: { modelName: 'partnerSession' },
    account: { modelName: 'partnerCredential' },
    verification: { modelName: 'partnerVerification' },
    plugins: [
      bearer(),
      magicLink({
        expiresIn: 600,
        storeToken: 'hashed',
        // In the fragment, which browsers never send, so the token stays out of server logs and referrers
        sendMagicLink: ({ email: to, token }) =>
          email.send({ to, link: `${env.ACCOUNT_DASHBOARD_URL}/#login=${token}` }),
      }),
    ],
  })

export type AccountAuth = ReturnType<typeof createAccountAuth>
