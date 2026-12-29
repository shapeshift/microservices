import { ConflictException, HttpException, Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import { isAPIError } from 'better-auth/api'

import type { PartnerUser } from '../prisma/client'
import { Prisma } from '../prisma/client'
import { PrismaService } from '../prisma/prisma.service'

import type { AccountAuth } from './account-auth'
import { ACCOUNT_AUTH } from './account-auth'
import type {
  AccountResponse,
  LoginDto,
  LoginResponse,
  ResetPasswordDto,
  SignUpDto,
  UpdateProfileDto,
  VerifyDto,
} from './types'

const CODE_COOLDOWN_MS = 60 * 1000

const toAccountResponse = (user: PartnerUser): AccountResponse => ({
  email: user.email,
  name: user.name,
  partnerName: user.partnerName,
  telegram: user.telegram,
  walletAddress: user.walletAddress,
})

const toHeaders = (token: string) => new Headers({ authorization: `Bearer ${token}` })

interface ApiErrorLike {
  message: string
  statusCode: number
  body?: { code?: string }
}

const toApiError = (error: unknown): ApiErrorLike | null =>
  isAPIError(error) ? (error as unknown as ApiErrorLike) : null

const run = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn()
  } catch (error) {
    const apiError = toApiError(error)
    if (apiError) throw new HttpException(apiError.message, apiError.statusCode)
    throw error
  }
}

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACCOUNT_AUTH) private readonly auth: AccountAuth,
  ) {}

  async signUp({ email, password }: SignUpDto): Promise<void> {
    // An unverified sign-up proves nothing about who owns the email, so a new one replaces it
    await this.prisma.partnerUser.deleteMany({ where: { email, emailVerified: false } })
    await run(() => this.auth.api.signUpEmail({ body: { email, password, name: '' } }))
  }

  async login({ email, password }: LoginDto): Promise<LoginResponse> {
    const token = await this.tryLogin(email, password)
    if (!token) await this.sendVerificationCode(email)
    return { token }
  }

  // The password is checked before the code: otherwise someone could sign up with another person's email and have
  // its owner verify an account whose password they did not choose.
  async verify({ email, password, code }: VerifyDto): Promise<LoginResponse> {
    const existing = await this.tryLogin(email, password)
    if (existing) return { token: existing }

    await run(() => this.auth.api.verifyEmailOTP({ body: { email, otp: code } }))
    return { token: await this.tryLogin(email, password) }
  }

  // Silent when nothing is sent, so callers cannot probe which emails exist
  async sendVerificationCode(email: string): Promise<void> {
    const user = await this.prisma.partnerUser.findUnique({ where: { email } })
    if (!user || user.emailVerified || (await this.isCoolingDown('email-verification', email))) return
    await run(() => this.auth.api.sendVerificationOTP({ body: { email, type: 'email-verification' } }))
  }

  async requestPasswordReset(email: string): Promise<void> {
    if (await this.isCoolingDown('forget-password', email)) return
    await run(() => this.auth.api.requestPasswordResetEmailOTP({ body: { email } }))
  }

  async resetPassword({ email, password, code }: ResetPasswordDto): Promise<void> {
    await run(() => this.auth.api.resetPasswordEmailOTP({ body: { email, password, otp: code } }))
  }

  async logout(token: string): Promise<void> {
    await this.prisma.partnerSession.deleteMany({ where: { token } })
  }

  async authenticate(token: string): Promise<string> {
    const session = await run(() => this.auth.api.getSession({ headers: toHeaders(token) }))
    if (!session) throw new UnauthorizedException('Invalid or expired account session')
    return session.user.id
  }

  async getAccount(userId: string): Promise<AccountResponse> {
    return toAccountResponse(await this.prisma.partnerUser.findUniqueOrThrow({ where: { id: userId } }))
  }

  async updateProfile(userId: string, data: UpdateProfileDto): Promise<AccountResponse> {
    const user = await this.prisma.partnerUser.update({
      where: { id: userId },
      data: {
        name: data.name.trim(),
        partnerName: data.partnerName.trim(),
        telegram: data.telegram?.replace(/^@/, '') ?? null,
      },
    })
    return toAccountResponse(user)
  }

  async linkWallet(userId: string, walletAddress: string): Promise<AccountResponse> {
    try {
      return toAccountResponse(await this.prisma.partnerUser.update({ where: { id: userId }, data: { walletAddress } }))
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('This wallet is already linked to another account')
      throw error
    }
  }

  // null means the password is right but the email is not verified; a wrong password throws
  private async tryLogin(email: string, password: string): Promise<string | null> {
    try {
      const { token } = await this.auth.api.signInEmail({ body: { email, password } })
      return token
    } catch (error) {
      const apiError = toApiError(error)
      if (apiError?.body?.code === 'EMAIL_NOT_VERIFIED') return null
      if (apiError) throw new HttpException(apiError.message, apiError.statusCode)
      throw error
    }
  }

  private async isCoolingDown(type: 'email-verification' | 'forget-password', email: string): Promise<boolean> {
    const recent = await this.prisma.partnerVerification.findFirst({
      where: {
        identifier: `${type}-otp-${email.toLowerCase()}`,
        createdAt: { gt: new Date(Date.now() - CODE_COOLDOWN_MS) },
      },
    })
    return recent !== null
  }
}
