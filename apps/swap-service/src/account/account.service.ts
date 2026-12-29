import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common'
import { isAPIError } from 'better-auth/api'

import type { PartnerUser } from '../prisma/client'
import { Prisma } from '../prisma/client'
import { PrismaService } from '../prisma/prisma.service'

import type { AccountAuth } from './account-auth'
import { ACCOUNT_AUTH } from './account-auth'
import { AccountLimitsService } from './account-limits.service'
import type {
  AccountResponse,
  LoginDto,
  LoginResponse,
  ResetPasswordDto,
  SignUpDto,
  UpdateProfileDto,
  VerifyDto,
} from './types'

const INVALID_CODE_MESSAGE = 'Invalid or expired code. After 3 wrong tries, ask for a new one'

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
  private readonly logger = new Logger(AccountService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: AccountLimitsService,
    @Inject(ACCOUNT_AUTH) private readonly auth: AccountAuth,
  ) {}

  async signUp({ email, password }: SignUpDto): Promise<void> {
    await this.limits.assertCanSendCode('verify', email)
    // An unverified sign-up proves nothing about who owns the email, so a new one replaces it
    await this.prisma.partnerUser.deleteMany({ where: { email, emailVerified: false } })
    await run(() => this.auth.api.signUpEmail({ body: { email, password, name: '' } }))
  }

  async login({ email, password }: LoginDto): Promise<LoginResponse> {
    const token = await this.checkPassword(email, password)
    if (!token) {
      // Limited means a code went out recently, so the verify screen is still the right next step
      await this.sendVerificationCode(email).catch((error: unknown) => {
        if (!(error instanceof HttpException)) throw error
      })
    }
    return { token }
  }

  // The password is checked before the code: otherwise someone could sign up with another person's email and have
  // its owner verify an account whose password they did not choose.
  async verify({ email, password, code }: VerifyDto): Promise<LoginResponse> {
    const existing = await this.checkPassword(email, password)
    if (existing) return { token: existing }

    await this.limits.assertCanGuessCode('verify', email)
    await this.checkCode(() => this.auth.api.verifyEmailOTP({ body: { email, otp: code } }))
    return { token: await this.tryLogin(email, password) }
  }

  async sendVerificationCode(email: string): Promise<void> {
    await this.limits.assertCanSendCode('verify', email)
    this.inBackground(async () => {
      const user = await this.prisma.partnerUser.findUnique({ where: { email } })
      if (!user || user.emailVerified) return
      await this.auth.api.sendVerificationOTP({ body: { email, type: 'email-verification' } })
    })
  }

  async requestPasswordReset(email: string): Promise<void> {
    await this.limits.assertCanSendCode('reset', email)
    this.inBackground(() => this.auth.api.requestPasswordResetEmailOTP({ body: { email } }))
  }

  async resetPassword({ email, password, code }: ResetPasswordDto): Promise<void> {
    await this.limits.assertCanGuessCode('reset', email)
    await this.checkCode(() => this.auth.api.resetPasswordEmailOTP({ body: { email, password, otp: code } }))
    await this.limits.clearLogin(email)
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

  private async checkPassword(email: string, password: string): Promise<string | null> {
    await this.limits.assertCanLogin(email)
    const token = await this.tryLogin(email, password)
    await this.limits.clearLogin(email)
    return token
  }

  // One answer for a wrong, expired or used-up code and for an unknown email, so none can be told apart
  private async checkCode(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn()
    } catch (error) {
      const apiError = toApiError(error)
      if (apiError && apiError.statusCode < 500) throw new BadRequestException(INVALID_CODE_MESSAGE)
      throw error
    }
  }

  // Not awaited, so the response time does not reveal whether the email has an account
  private inBackground(fn: () => Promise<unknown>): void {
    fn().catch((error: unknown) => this.logger.error('Failed to send an account code', error))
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
}
