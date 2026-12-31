import { AccountEmailService } from '../account-email.service'

// the shared env mock sets nothing, like a deployment that forgot about this
test('links are refused rather than logged unless explicitly enabled', async () => {
  await expect(
    new AccountEmailService().send({ to: 'ann@example.com', link: 'https://example.com/#login=abc' }),
  ).rejects.toThrow('No email provider')
})
