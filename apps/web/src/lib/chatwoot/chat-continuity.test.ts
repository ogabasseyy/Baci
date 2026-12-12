import { generateKeyPairSync } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { websiteContext } from './chat-continuity';
import { issueChatCustomerLinkToken } from './chat-customer-link-token';
import { continuitySubject } from './continuity-subject';

vi.mock('server-only', () => ({}));
const merchantId = '11111111-1111-4111-8111-111111111111';
const customerId = '22222222-2222-4222-8222-222222222222';
const binding = { merchantId, inboxId: 3, accountId: 4 };
const user = {
  phone: '2348031234567',
  phone_confirmed_at: '2026-01-01T00:00:00Z',
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
function setup() {
  vi.stubEnv(
    'EKAETTE_CONTINUITY_KEYS',
    JSON.stringify({ [merchantId]: 'a'.repeat(48) })
  );
  vi.stubEnv('EKAETTE_CONTINUITY_ORIGIN', 'https://voice.example.org');
  vi.stubEnv('EKAETTE_CHATWOOT_CHALLENGE_ISSUER', 'https://example.org');
  vi.stubEnv(
    'EKAETTE_CHATWOOT_CHALLENGE_PRIVATE_KEY',
    generateKeyPairSync('rsa', { modulusLength: 2048 })
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString()
  );
}
it('requires confirmed ownership and a current signed conversation link', async () => {
  setup();
  const send = vi
    .fn()
    .mockResolvedValue(Response.json({ context: 'green 512gb' }));
  vi.stubGlobal('fetch', send);
  expect(continuitySubject(merchantId, { phone: user.phone })).toBeUndefined();
  const subject = continuitySubject(merchantId, user);
  expect(subject).toMatch(/^[a-f0-9]{64}$/);
  const token = await issueChatCustomerLinkToken({
    merchantId,
    customerId,
    continuitySubject: subject,
  });
  const snapshot = {
    status: 'pending',
    id: 1,
    inbox_id: 3,
    account_id: 4,
    custom_attributes: { baci_customer_link: token },
  };
  for (const bad of [
    { inbox_id: 2 },
    { status: 'open' },
    { id: 2 },
    { custom_attributes: {} },
    { custom_attributes: { baci_customer_link: `${token}x` } },
  ]) {
    expect(
      await websiteContext(binding, { ...snapshot, ...bad }, 1, 7, 'iPhone 15')
    ).toBeNull();
  }
  for (const message of [
    'My name is Jane Smith',
    'My phone number is +234 803 123 4567',
  ]) {
    expect(await websiteContext(binding, snapshot, 1, 7, message)).toBeNull();
  }
  expect(send).not.toHaveBeenCalled();
  expect(
    (await websiteContext(binding, snapshot, 1, 7, 'iPhone 15'))?.context
  ).toBe('green 512gb');
  const body = send.mock.calls[0][1].body;
  expect(body).not.toContain(user.phone);
  expect(body).not.toContain(customerId);
  expect(JSON.parse(body).subject).toBe(subject);
});

it('does not authorize continuity with a stale customer note or cross-store token', async () => {
  setup();
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  const subject = continuitySubject(merchantId, user);
  for (const token of [
    await issueChatCustomerLinkToken(
      { merchantId, customerId, continuitySubject: subject },
      { now: new Date(Date.now() - 901000) }
    ),
    await issueChatCustomerLinkToken({
      merchantId: customerId,
      customerId,
      continuitySubject: subject,
    }),
    await issueChatCustomerLinkToken({ merchantId, customerId }),
  ]) {
    expect(
      await websiteContext(
        binding,
        {
          status: 'pending',
          id: 1,
          inbox_id: 3,
          account_id: 4,
          custom_attributes: { baci_customer_link: token },
        },
        1,
        7,
        'Can we continue?'
      )
    ).toBeNull();
  }
  expect(send).not.toHaveBeenCalled();
});

it('limits a pilot to one confirmed subject and stops on expiry or broken configuration', () => {
  setup();
  const subject = continuitySubject(merchantId, user);
  expect(subject).toBeTruthy();
  const setPilot = (expires: number) =>
    vi.stubEnv(
      'EKAETTE_CONTINUITY_PILOTS',
      JSON.stringify({ [merchantId]: { subject, expires } })
    );
  setPilot(Math.floor(Date.now() / 1000) + 600);
  expect(continuitySubject(merchantId, user)).toBe(subject);
  expect(
    continuitySubject(merchantId, { ...user, phone: '2348031234568' })
  ).toBeUndefined();
  setPilot(1);
  expect(continuitySubject(merchantId, user)).toBeUndefined();
  vi.stubEnv('EKAETTE_CONTINUITY_PILOTS', '{');
  expect(continuitySubject(merchantId, user)).toBeUndefined();
});
