import { AccountEmailService } from '../account-email.service'

// the shared env mock sets nothing, like a deployment that forgot about this
test('codes are refused rather than logged unless explicitly enabled', async () => {
  await expect(
    new AccountEmailService().send({ type: 'reset', to: 'ann@example.com', code: '123456' }),
  ).rejects.toThrow('No email provider')
})
