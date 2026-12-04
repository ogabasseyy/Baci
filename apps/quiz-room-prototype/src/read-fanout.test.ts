import { describe, expect, it, vi } from 'vitest';
import { createEmptyControlState } from './control-state';
import { sha256Hex } from './crypto';
import { readLiveFanout } from './read-fanout';

describe('live standings fanout', () => {
  it('shares one warm top 100 and returns only each authenticated reader’s position', async () => {
    const control = createEmptyControlState(Date.now());
    const row = {
      displayName: 'Top',
      rank: 1,
      score: 10,
      status: 'submitted',
      submittedAt: null,
      totalTimeSeconds: 1,
    };
    const top100 = await Promise.all(
      Array.from({ length: 100 }, async (_, i) => ({
        match: await sha256Hex(JSON.stringify(['event', `c${i}`])),
        entry: { ...row, rank: i + 1 },
      }))
    );
    const outside = { ...row, displayName: 'Outside', rank: 101 };
    const load = vi.fn(async (path: string) =>
      path === 'standings'
        ? { merchantId: 'merchant', version: 2, participantCount: 101, top100 }
        : {
            version: 2,
            players: [
              {
                match: await sha256Hex(JSON.stringify(['event', 'c100'])),
                entry: outside,
              },
            ],
          }
    );
    const cache = new Map<string, unknown>();
    const cached = async <T>(key: string, fill: () => Promise<T>) => {
      if (!cache.has(key)) cache.set(key, await fill());
      return cache.get(key) as T;
    };
    const read = (customerId: string) =>
      readLiveFanout({
        eventId: 'event',
        merchantId: 'merchant',
        customerId,
        userId: 'user',
        control,
        cached,
        load,
      });
    expect(await read('c0')).toMatchObject({
      entries: [
        expect.objectContaining({ isCurrentCustomer: true }),
        ...Array.from({ length: 99 }, () =>
          expect.objectContaining({ isCurrentCustomer: false })
        ),
      ],
      currentPlayer: null,
    });
    const second = await read('c100');
    expect(second.entries.every((x) => !x.isCurrentCustomer)).toBe(true);
    expect(second.currentPlayer).toEqual({
      ...outside,
      isCurrentCustomer: true,
    });
    expect(load.mock.calls.filter(([p]) => p === 'standings')).toHaveLength(1);
    control.deletedCustomerIds = ['c100'];
    await expect(read('c100')).rejects.toMatchObject({ status: 403 });
    control.deletedCustomerIds = [];
    control.blockedCustomerKeys = ['event:c100'];
    await expect(read('c100')).rejects.toMatchObject({ status: 403 });
  });
});

it('allows empty standings only when the snapshot names the caller’s merchant', async () => {
  const input = {
    eventId: 'event',
    merchantId: 'merchant',
    customerId: 'caller',
    userId: 'user',
    control: createEmptyControlState(Date.now()),
    cached: async <T>(_: string, fill: () => Promise<T>) => fill(),
    load: async () => ({
      merchantId: 'merchant',
      version: 0,
      participantCount: 0,
      top100: [],
    }),
  };
  await expect(readLiveFanout(input)).resolves.toMatchObject({
    status: 'live',
    entries: [],
  });
  await expect(
    readLiveFanout({
      ...input,
      merchantId: 'other-merchant',
    })
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    readLiveFanout({
      ...input,
      load: async () => ({ ...(await input.load()), merchantId: 'unknown' }),
    })
  ).rejects.toMatchObject({
    status: 503,
    code: 'QUIZ_RANK_PROJECTION_PENDING',
  });
});
