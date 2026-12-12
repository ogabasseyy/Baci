import { expect, it, vi } from 'vitest';
import { observeJumiaOperationalAuthority } from './web-operational-observation-store';
import {
  leaseId,
  ng,
  response,
  selfAuthorization as saScope,
  shop,
  shopId,
} from './web-operational-shops-transport.test-helpers';

const dependencies = vi.hoisted(() => ({ reserve: vi.fn(), send: vi.fn() }));
vi.mock('./jumia-quota-client', () => ({
  reserveJumiaRequestSlot: dependencies.reserve,
}));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: dependencies.send,
}));

type Options = Parameters<typeof observeJumiaOperationalAuthority>[0];
function fixture() {
  const signal = new AbortController();
  const expiresAt = Date.now() + 4000;
  const events: string[] = [];
  dependencies.send.mockReset();
  dependencies.reserve.mockReset();
  dependencies.reserve.mockImplementation(async () => ({
    consume: () => {
      events.push('quota');
      return true;
    },
  }));
  dependencies.send.mockImplementation(async () => {
    events.push('wire');
    return response([shop(shopId, ng)]);
  });
  const store = {
    open_observation: vi.fn<Options['store']['open_observation']>(async () => {
      events.push('opened');
      return { status: 'committed', value: { leaseId, expiresAt } };
    }),
    record_observation: vi.fn<Options['store']['record_observation']>(
      async () => {
        events.push('sealed');
        return { status: 'committed', value: true };
      }
    ),
  };
  const loadCredential = vi.fn<Options['loadCredential']>(async () => {
    events.push('loaded');
    return {
      scope: saScope,
      accessToken: 'synthetic.token',
      tokenExpiresAt: expiresAt,
    };
  });
  const isCurrent = vi.fn(() => true);
  const run = () =>
    observeJumiaOperationalAuthority({
      selected: { scope: saScope, isCurrent },
      loadCredential,
      store,
      signal: signal.signal,
    });
  return { events, expiresAt, isCurrent, loadCredential, run, signal, store };
}

it('ties the database nonce to exactly one authenticated, metered observation', async () => {
  const f = fixture();
  const result = await f.run();
  expect(result).toMatchObject({
    leaseId,
    scope: saScope,
    expiresAt: f.expiresAt,
    orderCountries: ['NG'],
    stockMarketplace: {
      countryCode: 'NG',
      marketplaceKey: saScope.marketplaceKey,
    },
  });
  expect(f.events).toEqual(['opened', 'loaded', 'quota', 'wire', 'sealed']);
  expect(f.store.open_observation).toHaveBeenCalledExactlyOnceWith(
    saScope,
    expect.any(AbortSignal)
  );
  expect(f.loadCredential).toHaveBeenCalledExactlyOnceWith(
    { leaseId, expiresAt: f.expiresAt, scope: saScope },
    expect.any(AbortSignal)
  );
  expect(f.store.record_observation).toHaveBeenCalledExactlyOnceWith(
    result,
    expect.any(AbortSignal)
  );
  expect(Object.hasOwn(result ?? {}, 'accessToken')).toBe(false);
});

it.each([
  ['missing', () => null],
  [
    'provisional',
    (expiresAt: number) => ({
      status: 'provisional',
      value: { leaseId, expiresAt },
    }),
  ],
  [
    'overlong',
    (expiresAt: number) => ({
      status: 'committed',
      value: { leaseId, expiresAt: expiresAt + 30_000 },
    }),
  ],
  [
    'foreign envelope',
    (expiresAt: number) => ({
      status: 'committed',
      value: { leaseId, expiresAt, merchantId: saScope.integrationId },
    }),
  ],
] as const)('holds before credential lookup for %s nonce evidence', async (_name, issue) => {
  const f = fixture();
  f.store.open_observation.mockResolvedValueOnce(issue(f.expiresAt));
  expect(await f.run()).toBeNull();
  expect(f.loadCredential).not.toHaveBeenCalled();
  expect(dependencies.send).not.toHaveBeenCalled();
});

it('cannot seal a resource from the wrong credential revision', async () => {
  const f = fixture();
  f.loadCredential.mockResolvedValueOnce({
    accessToken: 'synthetic.token',
    tokenExpiresAt: f.expiresAt,
    scope: { ...saScope, grantRevision: '888' },
  });
  expect(await f.run()).toBeNull();
  expect(dependencies.send).not.toHaveBeenCalled();
  expect(f.store.record_observation).not.toHaveBeenCalled();
});

it.each([
  true,
  null,
  { status: 'provisional', value: true },
  { status: 'committed', value: false },
])('does not offer authority after an unconfirmed seal (%j)', async (receipt) => {
  const f = fixture();
  f.store.record_observation.mockResolvedValueOnce(receipt);
  expect(await f.run()).toBeNull();
  expect(f.store.record_observation).toHaveBeenCalledTimes(1);
  expect(dependencies.send).toHaveBeenCalledTimes(1);
});

it('does not offer a completed seal once the selected scope is no longer current', async () => {
  const f = fixture();
  f.store.record_observation.mockImplementationOnce(async () => {
    f.isCurrent.mockReturnValue(false);
    return { status: 'committed', value: true };
  });
  expect(await f.run()).toBeNull();
});

it('returns on caller abort even when nonce issuance ignores cancellation', async () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    const issuance = Promise.withResolvers<unknown>();
    f.store.open_observation.mockReturnValueOnce(issuance.promise);
    const result = f.run();
    expect(f.store.open_observation).toHaveBeenCalledTimes(1);
    f.signal.abort();
    const watchdog = new Promise((resolve) => setTimeout(resolve, 50, 'hung'));
    const bounded = Promise.race([result, watchdog]);
    await vi.advanceTimersByTimeAsync(50);
    expect(await bounded).toBeNull();

    issuance.resolve({
      status: 'committed',
      value: { leaseId, expiresAt: f.expiresAt },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.loadCredential).not.toHaveBeenCalled();
    expect(dependencies.send).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('returns at the nonce deadline even when seal acknowledgement never arrives', async () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    const seal = Promise.withResolvers<unknown>();
    f.store.open_observation.mockResolvedValueOnce({
      status: 'committed',
      value: { leaseId, expiresAt: Date.now() + 50 },
    });
    f.store.record_observation.mockReturnValueOnce(seal.promise);
    const result = f.run();
    const watchdog = new Promise((resolve) => setTimeout(resolve, 200, 'hung'));
    const bounded = Promise.race([result, watchdog]);
    await vi.advanceTimersByTimeAsync(200);
    expect(f.store.record_observation).toHaveBeenCalledTimes(1);
    expect(await bounded).toBeNull();

    seal.resolve({ status: 'committed', value: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.store.record_observation).toHaveBeenCalledTimes(1);
    expect(dependencies.send).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it('spends one deadline across slow issuance and unresponsive credential lookup', async () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    const credential = Promise.withResolvers<null>();
    f.store.open_observation.mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                status: 'committed',
                value: { leaseId, expiresAt: Date.now() + 10_000 },
              }),
            10_000
          )
        )
    );
    f.loadCredential.mockReturnValueOnce(credential.promise);
    const watchdog = new Promise((resolve) =>
      setTimeout(resolve, 16_000, 'hung')
    );
    const bounded = Promise.race([f.run(), watchdog]);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(f.loadCredential).toHaveBeenCalledTimes(1);
    expect(await bounded).toBeNull();
    expect(dependencies.send).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('does not open a nonce when the current-scope check itself observes cancellation', async () => {
  const f = fixture();
  f.isCurrent.mockImplementationOnce(() => {
    f.signal.abort();
    return true;
  });
  expect(await f.run()).toBeNull();
  expect(f.store.open_observation).not.toHaveBeenCalled();
});
