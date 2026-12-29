import { Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { ScheduleModule } from '@nestjs/schedule'

import { AccountModule } from './account/account.module'
import { AffiliateModule } from './affiliate/affiliate.module'
import { ApiKeyGuard } from './auth/api-key.guard'
import { ChainAdaptersModule } from './lib/chain-adapters.module'
import { PrismaModule } from './prisma/prisma.module'
import { SwapsModule } from './swaps/swaps.module'

@Module({
  imports: [ScheduleModule.forRoot(), AccountModule, AffiliateModule, ChainAdaptersModule, PrismaModule, SwapsModule],
  providers: [{ provide: APP_GUARD, useClass: ApiKeyGuard }],
})
export class AppModule {}
