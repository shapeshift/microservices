import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import type { Request } from 'express'

import { AccountService } from './account.service'

// Separate from Authorization, which carries the SIWE token
export const ACCOUNT_TOKEN_HEADER = 'x-account-token'

export interface AccountRequest extends Request {
  accountUserId: string
  accountToken: string
}

@Injectable()
export class AccountGuard implements CanActivate {
  constructor(private readonly accountService: AccountService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AccountRequest>()
    const token = request.headers[ACCOUNT_TOKEN_HEADER]
    if (typeof token !== 'string' || !token) throw new UnauthorizedException('Missing account session')

    request.accountUserId = await this.accountService.authenticate(token)
    request.accountToken = token
    return true
  }
}
