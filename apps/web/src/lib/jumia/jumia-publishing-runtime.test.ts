import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { id, NOW } from './jumia-create-prepare.test-fixtures';
import { createJumiaPublishingRuntime } from './jumia-publishing-runtime';
import { publishingFixture } from './jumia-publishing-runtime.test-fixtures';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));
const send = vi.mocked(sendJumiaSingleHttpsAttempt);

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  send.mockReset();
});
afterEach(() => vi.restoreAllMocks());

function fixture() {
  const h = publishingFixture();
  send.mockImplementation(h.wire);
  const signal = new AbortController().signal;
  const runtime = createJumiaPublishingRuntime(h.ports);
  return {
    ...h,
    signal,
    publish: () => runtime.publish(signal),
    reconcile: () => runtime.reconcile(signal),
  };
}

it('is disabled without trusted infrastructure', async () => {
  const runtime = createJumiaPublishingRuntime();
  const signal = new AbortController().signal;
  expect(await runtime.preflight('page', signal)).toBe('disabled');
  expect(await runtime.publish(signal)).toBe('disabled');
  expect(await runtime.reconcile(signal)).toBe('disabled');
  expect(send).not.toHaveBeenCalled();
});

it('records durable attempts, then requires original feed and catalog evidence before creation', async () => {
  const h = fixture();
  expect(await h.publish()).toBe('recorded');
  expect(h.events).toEqual([
    'commit:finalize',
    'commit:claim',
    'POST',
    'commit:record',
    'commit:claim',
    'POST',
    'commit:record',
  ]);
  expect(h.receipts[0].checkpoint.stage).toBe('feed');
  expect(await h.reconcile()).toBe('progressed');
  expect(h.receipts[0].checkpoint).toMatchObject({
    stage: 'catalog',
    rows: [{ kind: 'pending' }],
  });
  expect(await h.reconcile()).toBe('finished');
  expect(h.receipts[0].checkpoint).toMatchObject({
    stage: 'finished',
    rows: [{ kind: 'created', sellerSku: 'SOURCE-1' }],
  });
  expect(h.receipts[1].checkpoint.stage).toBe('feed');
  expect(h.events.slice(-8)).toEqual([
    'commit:load',
    'commit:reserve',
    'GET',
    'commit:save',
    'commit:load',
    'commit:reserve',
    'GET',
    'commit:save',
  ]);
  expect(send.mock.calls.slice(2).map(([url]) => url)).toEqual([
    `https://vendor-api-staging.jumia.com/feeds/${h.receipts[0].feedId}`,
    `https://vendor-api-staging.jumia.com/catalog/products?shopId=${id(4)}&sellerSku=SOURCE-1`,
  ]);
});

it.each([
  'claim',
  'network',
  'record',
])('holds after %s ambiguity even on a fresh invocation', async (failure) => {
  const h = fixture();
  h.fault.loseCommit = failure;
  h.fault.network = failure === 'network';
  expect(await h.publish()).toBe('held');
  expect(h.attempts.size).toBe(1);
  expect(await createJumiaPublishingRuntime(h.ports).publish(h.signal)).toBe(
    'held'
  );
  if (failure !== 'record') expect(await h.reconcile()).toBe('held');
  expect(send).toHaveBeenCalledTimes(failure === 'claim' ? 0 : 1);
});

it.each([
  'sourceDigest',
  'batchId',
  'epochId',
  'merchantId',
  'shopId',
  'authorizationId',
  'countryCode',
  'integrationId',
  'requestFingerprint',
  'businessClientCode',
] as const)('rejects mismatched %s in a durable observation before finalization', async (key) => {
  const h = fixture();
  Object.assign(h.ticket.scope, {
    [key]: key.endsWith('Id') ? id(77) : `${'d'.repeat(63)}a`,
  });
  expect(await h.publish()).toBe('held');
  expect(h.ports.acquireR4).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it.each([
  'expired',
  'future',
  'oauth',
  'duplicate',
  'revision',
  'proof',
  'missing',
] as const)('holds %s evidence without session access', async (fault) => {
  const h = fixture();
  if (fault === 'expired') vi.mocked(Date.now).mockReturnValue(NOW + 5000);
  if (fault === 'future') vi.mocked(Date.now).mockReturnValue(NOW - 26000);
  if (fault === 'oauth')
    Object.assign(h.verified, { connectionMethod: 'oauth' });
  if (fault === 'duplicate')
    Object.assign(h.verified, { duplicateCheckStatus: 'found' });
  if (fault === 'revision') Object.assign(h.ticket, { grantRevision: '3' });
  if (fault === 'proof') h.verified.proofId = id(87);
  if (fault === 'missing')
    h.ports.loadVerifiedPreflight.mockResolvedValue(null);
  expect(await h.publish()).toBe('held');
  expect(h.ports.acquireR4).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('refuses a dispatch frame that outlives its original proof', async () => {
  const h = fixture();
  h.ticket.openedAt = new Date(NOW - 29_000).toISOString();
  h.ticket.expiresAt = new Date(NOW + 1_000).toISOString();
  expect(await h.publish()).toBe('held');
  expect(h.ports.dispatchCredential).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('holds a proof opened 999 microseconds in the future even in the current millisecond', async () => {
  const h = fixture();
  vi.spyOn(performance, 'now').mockReturnValue(100);
  h.ticket.openedAt = '2026-12-17T12:00:00.000999+00:00';
  h.ticket.expiresAt = '2026-12-17T12:00:30.000999+00:00';
  expect(await h.publish()).toBe('held');
  expect(h.ports.acquireR4).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it.each([
  'attempt',
  'feed',
  'scope',
  'lease',
  'oauth',
] as const)('refuses %s drift on the exact observation path before a GET', async (fault) => {
  const h = fixture();
  expect(await h.publish()).toBe('recorded');
  const target = await h.ports.loadAuthorizedAttempt(h.signal);
  if (!target) throw new Error('no attempt');
  if (fault === 'attempt')
    Object.assign(target, { attemptId: h.receipts[1].attemptId });
  if (fault === 'feed') Object.assign(target, { feedId: h.receipts[1].feedId });
  if (fault === 'scope')
    Object.assign(target, { scope: { ...target.scope, shopId: id(99) } });
  if (fault === 'lease') Object.assign(target, { leaseDeadline: NOW });
  if (fault === 'oauth')
    Object.assign(h.credential, { connectionMethod: 'oauth' });
  h.ports.loadAuthorizedAttempt.mockResolvedValue(target);
  expect(await h.reconcile()).toBe('held');
  expect(send).toHaveBeenCalledTimes(2);
});

it('does not reacquire quota or issue a GET after an uncertain reserve commit', async () => {
  const h = fixture();
  expect(await h.publish()).toBe('recorded');
  h.fault.loseCommit = 'reserve';
  expect(await h.reconcile()).toBe('held');
  expect(h.receipts[0].checkpoint).toMatchObject({ stage: 'feed', spent: 1 });
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([
  'finished',
  'exhausted',
] as const)('holds mismatched %s work before a read-free transition', async (stage) => {
  const h = fixture();
  expect(await h.publish()).toBe('recorded');
  const work = h.receipts[0];
  const { itemId, sellerSku } = work.items[0];
  h.receipts[0] = {
    ...work,
    scope: { ...work.scope, environment: 'production' },
    checkpoint:
      stage === 'finished'
        ? {
            stage,
            revision: 2,
            rows: [{ itemId, sellerSku, kind: 'rejected' }],
          }
        : { stage: 'feed', revision: 3, spent: 3, issue: null },
  };
  const before = structuredClone(h.receipts);
  expect(await h.reconcile()).toBe('held');
  expect(h.receipts).toEqual(before);
  expect(h.events).not.toContain('commit:load');
  expect(h.ports.observationCredential).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(2);
});
