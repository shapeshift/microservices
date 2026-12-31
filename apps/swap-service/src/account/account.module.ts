import { Module } from '@nestjs/common'

import { PrismaService } from '../prisma/prisma.service'

import { AccountController } from './account.controller'
import { AccountService } from './account.service'
import { ACCOUNT_AUTH, createAccountAuth } from './account-auth'
import { AccountEmailService } from './account-email.service'
import { AccountLimitsService } from './account-limits.service'

@Module({
  controllers: [AccountController],
  providers: [
    AccountService,
    AccountEmailService,
    AccountLimitsService,
    { provide: ACCOUNT_AUTH, useFactory: createAccountAuth, inject: [PrismaService, AccountEmailService] },
  ],
})
export class AccountModule {}
