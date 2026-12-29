import type { PrismaService } from '../../prisma/prisma.service'
import { AccountService } from '../account.service'
import type { AccountAuth } from '../account-auth'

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

function fixture({ user = null as unknown, recentCode = null as unknown } = {}) {
  const api = {
    signUpEmail: jest.fn().mockResolvedValue({}),
    signInEmail: jest.fn().mockResolvedValue({ token: 'session' }),
    verifyEmailOTP: jest.fn().mockResolvedValue({}),
    sendVerificationOTP: jest.fn().mockResolvedValue({}),
    requestPasswordResetEmailOTP: jest.fn().mockResolvedValue({}),
  }
  const prisma = {
    partnerUser: { deleteMany: jest.fn(), findUnique: jest.fn().mockResolvedValue(user) },
    partnerVerification: { findFirst: jest.fn().mockResolvedValue(recentCode) },
  }
  const service = new AccountService(prisma as unknown as PrismaService, { api } as unknown as AccountAuth)
  return { api, prisma, service }
}

test('sign-up only replaces an account whose email was never verified', async () => {
  const { prisma, service } = fixture()
  await service.signUp(credentials)
  expect(prisma.partnerUser.deleteMany).toHaveBeenCalledWith({
    where: { email: credentials.email, emailVerified: false },
  })
})

test('a wrong password never reaches the code check', async () => {
  const { api, service } = fixture()
  api.signInEmail.mockRejectedValue(apiError(401, 'INVALID_EMAIL_OR_PASSWORD'))
  await expect(service.verify({ ...credentials, code: '123456' })).rejects.toMatchObject({ status: 401 })
  expect(api.verifyEmailOTP).not.toHaveBeenCalled()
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
  expect(api.sendVerificationOTP).toHaveBeenCalledTimes(1)
})

test.each([
  ['unknown email', { user: null }],
  ['verified email', { user: { emailVerified: true } }],
  ['code sent less than a minute ago', { user: { emailVerified: false }, recentCode: {} }],
])('no verification code for %s', async (_, state) => {
  const { api, service } = fixture(state)
  await expect(service.sendVerificationCode(credentials.email)).resolves.toBeUndefined()
  expect(api.sendVerificationOTP).not.toHaveBeenCalled()
})

test('no reset code within a minute of the previous one', async () => {
  const { api, service } = fixture({ recentCode: {} })
  await service.requestPasswordReset(credentials.email)
  expect(api.requestPasswordResetEmailOTP).not.toHaveBeenCalled()
})
