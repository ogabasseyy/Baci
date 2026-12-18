import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  claim,
  metadata,
  projection,
  request,
  setup,
  ticket,
} from './jumia-preflight-credential-preparation.test-fixtures';
import { createJumiaPreflightCredentialFence } from './jumia-preflight-credential-preparation-fence';

const wall = Date.UTC(2030, 0, 1);

function start(canContinue?: () => boolean) {
  const controller = new AbortController();
  const budget = { deadline: 50_000, signal: controller.signal };
  return {
    fence: createJumiaPreflightCredentialFence(
      budget,
      wall + 30_000,
      wall,
      canContinue
    ),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  vi.setSystemTime(wall);
});
afterEach(() => void vi.useRealTimers());

it('does not add monotonic time after learning a shorter expiry on a stalled wall clock', () => {
  const { fence } = start();
  vi.spyOn(performance, 'now').mockReturnValue(9_000);

  expect(fence.cap(wall + 10_000)).toBe(true);
  expect(fence.reader().deadline).toBe(10_000);
  expect(fence.remaining()).toBe(1_000);
});

it('does not widen the original ticket window after learning a later token expiry', () => {
  const { fence } = start();

  expect(fence.cap(wall + 60_000)).toBe(true);
  expect(fence.reader().deadline).toBe(30_000);
});

it('permanently retires old reader handles when its monotonic clock rolls back', () => {
  const { fence } = start();
  const reader = fence.reader();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  expect(reader.isCurrent()).toBe(true);

  clock.mockReturnValue(999);
  expect(reader.isCurrent()).toBe(false);
  clock.mockReturnValue(2000);
  expect(reader.isCurrent()).toBe(false);
});

it('does not reopen a reader after the caller withdrew authority', () => {
  const canContinue = vi.fn(() => true);
  const { fence } = start(canContinue);
  const reader = fence.reader();
  expect(reader.isCurrent()).toBe(true);

  canContinue.mockReturnValue(false);
  expect(reader.isCurrent()).toBe(false);
  canContinue.mockReturnValue(true);
  expect(reader.isCurrent()).toBe(false);
});

const longClaim = { ...claim, deadline: '2030-01-01T00:01:30.123000+00:00' };
const traversalExpiry = '2030-01-01T00:00:03.123001+00:00';

it.each([
  'wall',
  'monotonic',
] as const)('refuses admission at the SQL traversal cutoff independently of the live claim (%s)', async (clock) => {
  const s = setup(undefined, {
    ...projection(),
    scopeExpiresAt: traversalExpiry,
  });
  const page = await s.preparePage(request, s.budget, longClaim, metadata);
  if (page.kind !== 'prepared')
    throw new Error('early traversal page unavailable');

  if (clock === 'wall') vi.setSystemTime(wall + 3_123);
  else vi.spyOn(performance, 'now').mockReturnValue(3_123);

  await expect(page.send(s.admit)).resolves.toMatchObject({
    phase: 'not-sent',
    reason: 'deadline',
  });
  expect(s.admit).not.toHaveBeenCalled();
  expect(s.send).not.toHaveBeenCalled();
});

it('rejects a credential cap later than the claim by one PostgreSQL microsecond', async () => {
  const s = setup(undefined, {
    ...projection(),
    scopeExpiresAt: '2030-01-01T00:01:30.123001+00:00',
  });
  await expect(
    s.preparePage(request, s.budget, longClaim, metadata)
  ).resolves.toEqual({ kind: 'not-prepared' });
  expect(s.getEncryptionKey).not.toHaveBeenCalled();
});

it('requires the observation cap to equal the ticket at PostgreSQL precision', async () => {
  const s = setup({
    ...projection(),
    scopeExpiresAt: '2030-01-01T00:00:30.000001+00:00',
  });
  await expect(s.prepareObservation(ticket, s.budget)).resolves.toBeNull();
  expect(s.getEncryptionKey).not.toHaveBeenCalled();
});

it('accepts equivalent UTC ticket and SQL cutoff spellings', async () => {
  const s = setup({
    ...projection(),
    scopeExpiresAt: '2030-01-01T00:00:30.000000+00:00',
  });
  const canonicalTicket = { ...ticket, expiresAt: '2030-01-01T00:00:30Z' };
  await expect(
    s.prepareObservation(canonicalTicket, s.budget)
  ).resolves.toMatchObject({ observationId: canonicalTicket.observationId });
});
