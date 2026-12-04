import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fixture,
  id,
  now,
  quota,
  wire,
} from './web-stock-lifecycle.test-helpers';
import {
  attemptId,
  batchId,
  feedId,
} from './web-stock-post-transport.test-helpers';

vi.mock('@/env', () => ({}));
vi.mock('./jumia-quota-client', () => ({ reserveJumiaRequestSlot: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));

const signal = new AbortController().signal;
const automaticAdmission =
  'SELECT jumia_stock_private.commit_automatic_stock_attempt($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::numeric,$7::numeric,$8::text) AS receipt';

function advanceTime(wall: number, elapsed: number) {
  vi.mocked(Date.now).mockReturnValue(wall);
  vi.mocked(performance.now).mockReturnValue(elapsed);
}

describe('dormant stock lifecycle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    wire.mockReset();
    quota.mockReset();
  });

  it('holds on cancellation even if a credential reader does not unwind', async () => {
    const f = fixture('oauth');
    const entered = Promise.withResolvers<void>();
    const stalled = Promise.withResolvers<never>();
    f.loadCredential.mockImplementation(() => {
      entered.resolve();
      return stalled.promise;
    });
    const caller = new AbortController();
    const operation = f.make().sendIssued(f, caller.signal);
    await entered.promise;
    caller.abort();
    expect(await operation).toBeNull();
    expect(f.state()).toBe('new');
    expect(wire).not.toHaveBeenCalled();
  }, 500);

  it.each([
    { crossedAt: 'credential', state: 'new' },
    { crossedAt: 'admission', state: 'unknown' },
  ] as const)('holds after wall rollback when proof expires at $crossedAt', async ({
    crossedAt,
    state,
  }) => {
    const f = fixture('oauth', {
      onBoundary(stage) {
        if (stage === 'projection') advanceTime(now - 7_000, 7_900);
        if (stage === crossedAt) advanceTime(now - 7_000, 8_050);
      },
    });
    expect(await f.make().sendIssued(f, signal)).toBeNull();
    expect(f.state()).toBe(state);
    expect(wire).not.toHaveBeenCalled();
  });

  it('accepts a valid late response when the POST began inside its proof', async () => {
    const f = fixture('self_authorization', {
      onBoundary(stage) {
        if (stage === 'POST') advanceTime(now + 8_050, 8_050);
      },
    });
    expect(await f.make().sendIssued(f, signal)).toMatchObject({
      status: 'accepted',
      feedId,
    });
    expect(f.state()).toBe('accepted');
    expect(wire).toHaveBeenCalledTimes(1);
  });

  it('holds if the proof expires inside the transport before the physical POST', async () => {
    const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
    let preparedWireSignal = false;
    const f = fixture('oauth', {
      onBoundary(stage) {
        if (stage === 'projection') advanceTime(now - 7_000, 7_900);
        if (stage === 'admission') {
          vi.spyOn(AbortSignal, 'timeout').mockImplementation((duration) => {
            // The transport creates its response signal after the outer
            // worker's dispatch check, but before invoking the actual wire.
            preparedWireSignal = true;
            advanceTime(now - 7_000, 8_050);
            return nativeTimeout(duration);
          });
        }
      },
    });
    expect(await f.make().sendIssued(f, signal)).toBeNull();
    expect(preparedWireSignal).toBe(true);
    expect(f.state()).toBe('unknown');
    expect(wire).not.toHaveBeenCalled();
  });

  it.each([
    'oauth',
    'self_authorization',
  ] as const)('dispatches once then separately reconciles the accepted %s feed', async (mode) => {
    const f = fixture(mode);
    const request = {
      selected: f.selected,
      observation: f.observation,
      issued: f.issued,
    };
    const accepted = await f.make().sendIssued(request, signal);
    expect(accepted).toEqual({
      status: 'accepted',
      batchId,
      attemptId,
      feedId,
      observationId: f.observation.leaseId,
    });
    if (!accepted) throw new Error('missing acknowledgement');
    expect(f.admissionStatements).toEqual([automaticAdmission]);
    expect(f.state()).toBe('accepted');
    expect(await f.make().sendIssued(request, signal)).toBeNull();
    const reconcile = { selected: f.selected, accepted, previousLeaseId: null };
    expect(
      await f
        .make()
        .reconcileAccepted({ ...reconcile, observation: f.observation }, signal)
    ).toBe('held');
    vi.mocked(Date.now).mockReturnValue(now + 10);
    expect(
      await f
        .make()
        .reconcileAccepted({ ...reconcile, observation: f.later }, signal)
    ).toBe('settled');
    expect(
      f.events.filter((event) => ['POST', 'GET quota', 'GET'].includes(event))
    ).toEqual(['POST', 'GET quota', 'GET']);
    expect(f.state()).toBe('settled');
  });

  it('holds SQL NULL from automatic admission without a legacy attempt or POST', async () => {
    const f = fixture('oauth', { admission: 'missing_history' });
    expect(await f.make().sendIssued(f, signal)).toBeNull();
    expect(wire).not.toHaveBeenCalled();
    expect(f.admissionStatements).toEqual([automaticAdmission]);
    expect(f.state()).toBe('new');
  });

  it.each([
    { label: 'crossed proof', projection: { proofId: id(99) } },
    { label: 'changed proof time', projection: { proofExpiresAt: now + 7000 } },
    { label: 'private projection fields', projection: { readSet: {} } },
  ])('holds $label without loading a credential', async ({ projection }) => {
    const f = fixture('oauth', { projection });
    expect(await f.make().sendIssued(f, signal)).toBeNull();
    expect(f.loadCredential).not.toHaveBeenCalled();
    expect(f.state()).toBe('new');
  });

  it.each([
    [{ admission: 'lose_ack' }, 'unknown', 0],
    [{ loseAcceptanceAck: true }, 'accepted', 1],
    [{ acceptance: 'true' }, 'unknown', 1],
    [{ acceptance: false }, 'unknown', 1],
    [{ admission: 'refuse_release' }, 'unknown', 0],
  ] as const)('holds and never resends after %j', async (options, state, posts) => {
    const f = fixture('self_authorization', options);
    expect(await f.make().sendIssued(f, signal)).toBeNull();
    expect(await f.make().sendIssued(f, signal)).toBeNull();
    expect(f.state()).toBe(state);
    expect(f.events.filter((event) => event === 'POST')).toHaveLength(posts);
  });

  it('holds a crossed accepted feed before a quota charge or read', async () => {
    const f = fixture('oauth', { crossedFeed: true });
    const accepted = await f.make().sendIssued(f, signal);
    if (!accepted) throw new Error('missing acknowledgement');
    vi.mocked(Date.now).mockReturnValue(now + 10);
    expect(
      await f.make().reconcileAccepted(
        {
          selected: f.selected,
          accepted,
          previousLeaseId: null,
          observation: f.later,
        },
        signal
      )
    ).toBe('held');
    expect(quota).not.toHaveBeenCalled();
    expect(f.state()).toBe('accepted');
  });
});
