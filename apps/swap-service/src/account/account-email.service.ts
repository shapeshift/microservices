import { Injectable, Logger } from '@nestjs/common'

import { env } from '../env'

export interface AccountEmail {
  to: string
  link: string
}

// No email provider is chosen yet. Links are only printed where ACCOUNT_LINKS_IN_LOGS turns it on, so a deployment
// that sets nothing never leaks them.
@Injectable()
export class AccountEmailService {
  private readonly logger = new Logger(AccountEmailService.name)

  // eslint-disable-next-line @typescript-eslint/require-await
  async send({ to, link }: AccountEmail): Promise<void> {
    if (!env.ACCOUNT_LINKS_IN_LOGS) throw new Error('No email provider configured')

    this.logger.log(`[local email] login link to ${to}: ${link}`)
  }
}
