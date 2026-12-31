import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import * as crypto from 'crypto'

import { PrismaService } from '../prisma/prisma.service'

const MINUTE = 60
const DAY = 24 * 60 * MINUTE

const LINKS_PER_DAY = 10

const tooMany = (message: string) => new HttpException(message, HttpStatus.TOO_MANY_REQUESTS)

// public-api limits by IP; these limit by email, so spreading requests over many addresses does not help.
// Requests count whether or not the email has an account, so being limited reveals nothing.
@Injectable()
export class AccountLimitsService {
  constructor(private readonly prisma: PrismaService) {}

  async assertCanSendLink(email: string): Promise<void> {
    if (!(await this.consume('link-cooldown', email, 1, MINUTE)))
      throw tooMany('Please wait a minute before asking for another link')
    if (!(await this.consume('links', email, LINKS_PER_DAY, DAY)))
      throw tooMany('Too many links requested for this email. Try again tomorrow')
  }

  private toKey(scope: string, email: string): string {
    return `${scope}:${crypto.createHash('sha256').update(email.toLowerCase()).digest('hex')}`
  }

  // One atomic statement on the database clock, so it holds across requests and replicas
  private async consume(scope: string, email: string, max: number, windowSeconds: number): Promise<boolean> {
    await this.prisma.$executeRaw`DELETE FROM "partner_limits" WHERE "expires_at" <= timezone('utc', now())`
    const [{ count }] = await this.prisma.$queryRaw<[{ count: number }]>`
      INSERT INTO "partner_limits" AS l ("key", "count", "expires_at")
      VALUES (${this.toKey(scope, email)}, 1, timezone('utc', now()) + ${windowSeconds}::int * interval '1 second')
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN l."expires_at" <= timezone('utc', now()) THEN 1 ELSE l."count" + 1 END,
        "expires_at" = CASE WHEN l."expires_at" <= timezone('utc', now()) THEN EXCLUDED."expires_at" ELSE l."expires_at" END
      RETURNING l."count"`
    return count <= max
  }
}
