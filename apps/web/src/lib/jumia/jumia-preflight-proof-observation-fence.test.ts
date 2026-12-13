import { afterEach, describe, expect, it, vi } from 'vitest';
import { runJumiaPreflightProofObservation } from './jumia-preflight-proof-observation';
import {
  ACCEPTED_TICKET,
  NOW,
  RESULT,
  scenario,
} from './jumia-preflight-proof-observation.test-fixtures';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Jumia proof observation deadline fence', () => {
  it.each([
    'caller',
    'pre-begin monotonic cap',
    'ticket wall translation',
  ] as const)('pins the earliest limit from the %s clock before preparation', async (reason) => {
    const { input, clock, ports } = scenario();
    const initial = performance.now();
    const mono = vi.spyOn(performance, 'now').mockReturnValue(initial);
    const deadline = initial + (reason === 'caller' ? 2000 : 60_000);
    if (reason === 'pre-begin monotonic cap') {
      clock.mockReturnValue(NOW - 1000);
      ports.beginObservation.mockImplementation(
        async (_env, _target, budget) => {
          expect(budget.deadline).toBe(initial + 30_000);
          mono.mockReturnValue(initial + 10_000);
          clock.mockReturnValue(NOW + 1000);
          return {
            ...ACCEPTED_TICKET,
            openedAt: '2026-12-03T09:00:02Z',
            expiresAt: '2026-12-03T09:00:32Z',
          };
        }
      );
    }
    if (reason === 'ticket wall translation') {
      const sampleOrder: string[] = [];
      ports.beginObservation.mockImplementation(async () => {
        mono.mockImplementation(() => {
          sampleOrder.push('monotonic');
          return initial;
        });
        clock.mockImplementation(() => {
          sampleOrder.push('wall');
          return NOW;
        });
        return ACCEPTED_TICKET;
      });
      ports.prepareObservation.mockImplementation(async () => {
        expect(sampleOrder.length).toBeGreaterThan(0);
        expect(sampleOrder).toEqual(
          Array.from({ length: sampleOrder.length / 2 }, () => [
            'monotonic',
            'wall',
          ]).flat()
        );
        return null;
      });
    }

    await runJumiaPreflightProofObservation(
      { ...input, budget: { ...input.budget, deadline } },
      ports
    );

    expect(ports.prepareObservation).toHaveBeenCalledOnce();
    const expectedDelta =
      reason === 'caller'
        ? 2000
        : reason === 'pre-begin monotonic cap'
          ? 30_000
          : 29_123;
    expect(ports.prepareObservation.mock.calls[0]?.[1].deadline).toBe(
      initial + expectedDelta
    );
  });

  it.each([
    ['already expired', NOW + 30_000],
    ['future openedAt', NOW - 1000],
  ])('does not prepare a ticket %s relative to wall time', async (_reason, wall) => {
    const { input, clock, ports } = scenario();
    clock.mockReturnValue(wall);

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({
      kind: 'interrupted',
    });

    expect(ports.prepareObservation).not.toHaveBeenCalled();
  });

  it.each([
    'authenticateScheduler',
    'chooseTarget',
    'beginObservation',
    'prepareObservation',
    'reserveObservation',
    'observe',
    'recordObservation',
    'stampReceipt',
  ] as const)('bounds a hanging %s seam and never re-dispatches it', async (phase) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { input, observe, ports } = scenario();
    const entered = Promise.withResolvers<AbortSignal>();
    const never = new Promise<never>(() => undefined);
    switch (phase) {
      case 'observe':
        observe.mockImplementation(async (budget) => {
          entered.resolve(budget.signal);
          return never;
        });
        break;
      case 'authenticateScheduler':
      case 'reserveObservation':
        ports[phase].mockImplementation(async (budget) => {
          entered.resolve(budget.signal);
          return never;
        });
        break;
      case 'beginObservation':
        ports[phase].mockImplementation(async (_env, _target, budget) => {
          entered.resolve(budget.signal);
          return never;
        });
        break;
      default:
        ports[phase].mockImplementation(async (_input, budget) => {
          entered.resolve(budget.signal);
          return never;
        });
    }

    const pending = runJumiaPreflightProofObservation(input, ports);
    const signal = await entered.promise;
    await vi.advanceTimersByTimeAsync(60_001);
    const dispatchedWrite =
      phase === 'recordObservation' || phase === 'stampReceipt';

    await expect(pending).resolves.toEqual({
      kind: dispatchedWrite ? 'indeterminate' : 'interrupted',
    });
    expect(signal.aborted).toBe(true);
    expect(phase === 'observe' ? observe : ports[phase]).toHaveBeenCalledOnce();
    expect(ports.recordObservation).toHaveBeenCalledTimes(
      dispatchedWrite ? 1 : 0
    );
    expect(ports.stampReceipt).toHaveBeenCalledTimes(
      phase === 'stampReceipt' ? 1 : 0
    );
  });

  it('caller abort returns an indeterminate record result and ignores a later UUID', async () => {
    const { input, stop, ports } = scenario();
    const started = Promise.withResolvers<void>();
    const record = Promise.withResolvers<string>();
    ports.recordObservation.mockImplementation(async () => {
      started.resolve();
      return record.promise;
    });

    const pending = runJumiaPreflightProofObservation(input, ports);
    await started.promise;
    stop.abort();
    await expect(pending).resolves.toEqual({ kind: 'indeterminate' });
    record.resolve(RESULT);
    await Promise.resolve();

    expect(ports.recordObservation).toHaveBeenCalledOnce();
    expect(ports.stampReceipt).not.toHaveBeenCalled();
  });
});
