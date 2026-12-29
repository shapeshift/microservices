import { betterAuth } from 'better-auth'
import { prismaAdapter } from 'better-auth/adapters/prisma'
import { bearer, emailOTP } from 'better-auth/plugins'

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
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      // sign-up answers the same whether or not the email is taken; only its owner is told
      onExistingUserSignUp: ({ user }) => email.send({ type: 'already-registered', to: user.email }),
    },
    emailVerification: { sendOnSignUp: true, sendOnSignIn: false },
    plugins: [
      bearer(),
      emailOTP({
        otpLength: 6,
        expiresIn: 600,
        allowedAttempts: 3,
        storeOTP: 'hashed',
        overrideDefaultEmailVerification: true,
        sendVerificationOTP: ({ email: to, otp, type }) =>
          email.send({ type: type === 'forget-password' ? 'reset' : 'verify', to, code: otp }),
      }),
    ],
  })

export type AccountAuth = ReturnType<typeof createAccountAuth>
