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

const apiError = (statusCode: number, code: string) => Object.assign(new Error(code), { statusCode, body: { code } })

const credentials = { email: 'ann@example.com', password: 'Passw0rd_1' }

const flush = () => new Promise((resolve) => setImmediate(resolve))

function fixture({ user = null as unknown } = {}) {
  const api = {
    signUpEmail: jest.fn().mockResolvedValue({}),
    signInEmail: jest.fn().mockResolvedValue({ token: 'session' }),
    verifyEmailOTP: jest.fn().mockResolvedValue({}),
    sendVerificationOTP: jest.fn().mockResolvedValue({}),
    requestPasswordResetEmailOTP: jest.fn().mockResolvedValue({}),
    resetPasswordEmailOTP: jest.fn().mockResolvedValue({}),
  }
  const prisma = { partnerUser: { deleteMany: jest.fn(), findUnique: jest.fn().mockResolvedValue(user) } }
  const limits = {
    assertCanSendCode: jest.fn().mockResolvedValue(undefined),
    assertCanGuessCode: jest.fn().mockResolvedValue(undefined),
    assertCanLogin: jest.fn().mockResolvedValue(undefined),
    clearLogin: jest.fn().mockResolvedValue(undefined),
  }
  const service = new AccountService(
    prisma as unknown as PrismaService,
    limits as unknown as AccountLimitsService,
    { api } as unknown as AccountAuth,
  )
  return { api, prisma, limits, service }
}

const limited = new HttpException('limited', 429)

test('sign-up only replaces an account whose email was never verified', async () => {
  const { prisma, service } = fixture()
  await service.signUp(credentials)
  expect(prisma.partnerUser.deleteMany).toHaveBeenCalledWith({
    where: { email: credentials.email, emailVerified: false },
  })
})

test('a limited sign-up leaves the pending account alone and sends nothing', async () => {
  const { api, prisma, limits, service } = fixture()
  limits.assertCanSendCode.mockRejectedValue(limited)
  await expect(service.signUp(credentials)).rejects.toMatchObject({ status: 429 })
  expect(prisma.partnerUser.deleteMany).not.toHaveBeenCalled()
  expect(api.signUpEmail).not.toHaveBeenCalled()
})

test('a wrong password never reaches the code check and stays counted', async () => {
  const { api, limits, service } = fixture()
  api.signInEmail.mockRejectedValue(apiError(401, 'INVALID_EMAIL_OR_PASSWORD'))
  await expect(service.verify({ ...credentials, code: '123456' })).rejects.toMatchObject({ status: 401 })
  expect(api.verifyEmailOTP).not.toHaveBeenCalled()
  expect(limits.clearLogin).not.toHaveBeenCalled()
})

test('a locked email is refused before the password is checked', async () => {
  const { api, limits, service } = fixture()
  limits.assertCanLogin.mockRejectedValue(limited)
  await expect(service.login(credentials)).rejects.toMatchObject({ status: 429 })
  expect(api.signInEmail).not.toHaveBeenCalled()
})

test('verify opens a session once the code is accepted', async () => {
  const { api, service } = fixture()
  api.signInEmail.mockRejectedValueOnce(apiError(403, 'EMAIL_NOT_VERIFIED'))
  await expect(service.verify({ ...credentials, code: '123456' })).resolves.toEqual({ token: 'session' })
  expect(api.verifyEmailOTP).toHaveBeenCalledTimes(1)
})

test('login on an unverified email sends a code and returns no token', async () => {
  const { api, service } = fixture({ user: { emailVerified: false } })
  api.signInEmail.mockRejectedValue(apiError(403, 'EMAIL_NOT_VERIFIED'))
  await expect(service.login(credentials)).resolves.toEqual({ token: null })
  await flush()
  expect(api.sendVerificationOTP).toHaveBeenCalledTimes(1)
})

test('login on an unverified email still works while codes are limited', async () => {
  const { api, limits, service } = fixture({ user: { emailVerified: false } })
  api.signInEmail.mockRejectedValue(apiError(403, 'EMAIL_NOT_VERIFIED'))
  limits.assertCanSendCode.mockRejectedValue(limited)
  await expect(service.login(credentials)).resolves.toEqual({ token: null })
})

test.each([
  ['unknown email', null],
  ['verified email', { emailVerified: true }],
])('no verification code for %s, without saying so', async (_, user) => {
  const { api, service } = fixture({ user })
  await expect(service.sendVerificationCode(credentials.email)).resolves.toBeUndefined()
  await flush()
  expect(api.sendVerificationOTP).not.toHaveBeenCalled()
})

test('every rejected code gets the same answer', async () => {
  const { api, service } = fixture()
  const answers = await Promise.all(
    [apiError(400, 'INVALID_OTP'), apiError(400, 'OTP_EXPIRED'), apiError(403, 'TOO_MANY_ATTEMPTS')].map((error) => {
      api.resetPasswordEmailOTP.mockRejectedValueOnce(error)
      return service.resetPassword({ ...credentials, code: '123456' }).catch((e: HttpException) => e.getResponse())
    }),
  )
  expect(answers[0]).toMatchObject({ statusCode: 400 })
  expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1)
})
