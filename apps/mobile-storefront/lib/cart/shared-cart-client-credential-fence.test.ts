import { createNativeCartClient } from './shared-cart-client';

let resolveCredentialHeaders:
  | ((value: Record<string, string>) => void)
  | undefined;

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(),
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}));
jest.mock('./client-credential', () => ({
  cartClientCredentialHeaders: () =>
    new Promise<Record<string, string>>((resolve) => {
      resolveCredentialHeaders = resolve;
    }),
}));

it('aborts before dispatching fetcher when isCurrent flips false while loading credential headers', async () => {
  let current = true;
  const fetcher = jest.fn();
  const client = createNativeCartClient(
    {
      apiOrigin: 'https://usebaci.com',
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'shop',
    },
    {
      get: jest.fn().mockResolvedValue('cp1.session.signature'),
      remove: jest.fn().mockResolvedValue(undefined),
      set: jest.fn().mockResolvedValue(undefined),
    },
    fetcher,
    () => current
  );

  const pendingCommand = client.command(
    {
      command: { type: 'clear' },
      expectedVersion: 1,
      operationId: 'op-fenced-1',
    },
    '22222222-2222-4222-8222-222222222222'
  );

  for (let i = 0; i < 10 && !resolveCredentialHeaders; i++) {
    await Promise.resolve();
  }
  current = false;
  resolveCredentialHeaders?.({
    'x-baci-client-credential': '44444444-4444-4444-8444-444444444444',
  });

  await expect(pendingCommand).rejects.toMatchObject({
    code: 'session_changed',
  });
  expect(fetcher).not.toHaveBeenCalled();
});
