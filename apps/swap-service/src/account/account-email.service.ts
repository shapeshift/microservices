import { Injectable, Logger } from '@nestjs/common'

import { env } from '../env'

export type AccountEmail =
  | { type: 'verify'; to: string; code: string }
  | { type: 'reset'; to: string; code: string }
  | { type: 'already-registered'; to: string }

// No email provider is chosen yet. Codes are only printed where ACCOUNT_CODES_IN_LOGS turns it on, so a deployment
// that sets nothing never leaks them.
@Injectable()
export class AccountEmailService {
  private readonly logger = new Logger(AccountEmailService.name)

  // eslint-disable-next-line @typescript-eslint/require-await
  async send(email: AccountEmail): Promise<void> {
    if (!env.ACCOUNT_CODES_IN_LOGS) throw new Error('No email provider configured')

    const body = 'code' in email ? `code ${email.code}` : 'you already have an account, log in instead'
    this.logger.log(`[local email] ${email.type} to ${email.to}: ${body}`)
  }
}
