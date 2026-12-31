import { HttpException } from '@nestjs/common'

import type { PrismaService } from '../../prisma/prisma.service'
import { AccountService } from '../account.service'
import type { AccountAuth } from '../account-auth'
import type { AccountLimitsService } from '../account-limits.service'

// better-auth is ESM-only, which Jest's CJS loader can't parse
jest.mock('../account-auth', () => ({ ACCOUNT_AUTH: Symbol('ACCOUNT_AUTH') }))
jest.mock(
  'better-auth/api',
  () => ({ isAPIError: (error: unknown) => error instanceof Error && 'statusCode' in error }),
  {
    virtual: true,
  },
)

const apiError = (statusCode: number) => Object.assign(new Error('api error'), { statusCode })

function fixture() {
  const api = {
    signInMagicLink: jest.fn().mockResolvedValue({ status: true }),
    magicLinkVerify: jest.fn().mockResolvedValue({ token: 'session' }),
  }
  const limits = { assertCanSendLink: jest.fn().mockResolvedValue(undefined) }
  const service = new AccountService(
    {} as PrismaService,
    limits as unknown as AccountLimitsService,
    { api } as unknown as AccountAuth,
  )
  return { api, limits, service }
}

test('the same email in another letter case is the same account and the same limit', async () => {
  const { api, limits, service } = fixture()
  await service.sendLoginLink('Ann@Example.com')
  expect(limits.assertCanSendLink).toHaveBeenCalledWith('ann@example.com')
  expect(api.signInMagicLink).toHaveBeenCalledWith(expect.objectContaining({ body: { email: 'ann@example.com' } }))
})

test('a limited email is sent nothing', async () => {
  const { api, limits, service } = fixture()
  limits.assertCanSendLink.mockRejectedValue(new HttpException('limited', 429))
  await expect(service.sendLoginLink('ann@example.com')).rejects.toMatchObject({ status: 429 })
  expect(api.signInMagicLink).not.toHaveBeenCalled()
})

test('a link opens a session', async () => {
  const { service } = fixture()
  await expect(service.login('link')).resolves.toEqual({ token: 'session' })
})

test('the redirect Better Auth throws for a dead link becomes a 400', async () => {
  const { api, service } = fixture()
  api.magicLinkVerify.mockRejectedValue(apiError(302))
  await expect(service.login('link')).rejects.toMatchObject({ status: 400 })
})

test('a server failure is not reported as a dead link', async () => {
  const { api, service } = fixture()
  api.magicLinkVerify.mockRejectedValue(apiError(500))
  await expect(service.login('link')).rejects.toMatchObject({ statusCode: 500 })
})
