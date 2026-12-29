import { Injectable, Logger } from '@nestjs/common'

export type AccountEmail =
  | { type: 'verify'; to: string; code: string }
  | { type: 'reset'; to: string; code: string }
  | { type: 'already-registered'; to: string }

// No email provider is chosen yet: codes are printed locally and refused in production, so they never reach real logs.
@Injectable()
export class AccountEmailService {
  private readonly logger = new Logger(AccountEmailService.name)

  // eslint-disable-next-line @typescript-eslint/require-await
  async send(email: AccountEmail): Promise<void> {
    if (process.env.NODE_ENV === 'production') throw new Error('No email provider configured')

    const body = 'code' in email ? `code ${email.code}` : 'you already have an account, log in instead'
    this.logger.log(`[local email] ${email.type} to ${email.to}: ${body}`)
  }
}
