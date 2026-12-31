import { BadRequestException, ConflictException, Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import { isAPIError } from 'better-auth/api'

import type { PartnerUser } from '../prisma/client'
import { Prisma } from '../prisma/client'
import { PrismaService } from '../prisma/prisma.service'

import type { AccountAuth } from './account-auth'
import { ACCOUNT_AUTH } from './account-auth'
import { AccountLimitsService } from './account-limits.service'
import type { AccountResponse, LoginResponse, UpdateProfileDto } from './types'

const INVALID_LINK_MESSAGE = 'This link has expired or was already used. Ask for a new one.'

const toAccountResponse = (user: PartnerUser): AccountResponse => ({
  email: user.email,
  name: user.name,
  partnerName: user.partnerName,
  telegram: user.telegram,
  walletAddress: user.walletAddress,
})

const toHeaders = (token: string) => new Headers({ authorization: `Bearer ${token}` })

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: AccountLimitsService,
    @Inject(ACCOUNT_AUTH) private readonly auth: AccountAuth,
  ) {}

  // Signing up and logging in are the same request, so the answer says nothing about who has an account
  async sendLoginLink(rawEmail: string): Promise<void> {
    const email = rawEmail.toLowerCase()
    await this.limits.assertCanSendLink(email)
    await this.auth.api.signInMagicLink({ body: { email }, headers: new Headers() })
  }

  // Opening the link proves the email, which creates the account the first time
  async login(linkToken: string): Promise<LoginResponse> {
    try {
      const { token } = await this.auth.api.magicLinkVerify({ query: { token: linkToken }, headers: new Headers() })
      return { token }
    } catch (error) {
      // Better Auth answers a dead link with a redirect
      if (isAPIError(error) && (error as unknown as { statusCode: number }).statusCode < 500)
        throw new BadRequestException(INVALID_LINK_MESSAGE)
      throw error
    }
  }

  async logout(token: string): Promise<void> {
    await this.prisma.partnerSession.deleteMany({ where: { token } })
  }

  async authenticate(token: string): Promise<string> {
    const session = await this.auth.api.getSession({ headers: toHeaders(token) })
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
}
