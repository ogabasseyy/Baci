import { afterEach, describe, expect, it, vi } from 'vitest';
import { runJumiaPreflightProofObservation } from './jumia-preflight-proof-observation';
import {
  NOW,
  RESULT,
  scenario,
} from './jumia-preflight-proof-observation.test-fixtures';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('proof observation scheduler fences', () => {
  it.each([
    ['hard-off', 'disabled'],
    ['unauthenticated', 'unauthorized'],
    ['missing environment', 'unavailable'],
    ['already aborted', 'interrupted'],
  ])('does not select a trusted target when %s', async (reason, kind) => {
    const { input, stop, ports } = scenario();
    if (reason === 'hard-off') ports.isEnabled.mockReturnValue(false);
    if (reason === 'unauthenticated')
      ports.authenticateScheduler.mockResolvedValue(false);
    if (reason === 'already aborted') stop.abort();
    const request =
      reason === 'missing environment'
        ? { ...input, environment: undefined as never }
        : input;

    await expect(
      runJumiaPreflightProofObservation(request, ports)
    ).resolves.toEqual({ kind });

    expect(ports.isEnabled).toHaveBeenCalledOnce();
    expect(ports.authenticateScheduler).toHaveBeenCalledTimes(
      reason === 'unauthenticated' || reason === 'missing environment' ? 1 : 0
    );
    expect(ports.chooseTarget).not.toHaveBeenCalled();
    expect(ports.beginObservation).not.toHaveBeenCalled();
  });

  it('does not begin on a noncanonical or missing trusted target', async () => {
    const { input, ports } = scenario();
    ports.chooseTarget.mockResolvedValue({
      kind: 'accepted-proof',
      batchId: RESULT.toUpperCase(),
    });

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({
      kind: 'unavailable',
    });

    expect(ports.beginObservation).not.toHaveBeenCalled();
  });

  it.each([
    { observationId: RESULT },
    { grantRevision: '28' },
    { token: 'synthetic.token' },
  ])('does not reserve quota for a nonmatching preparation (%j)', async (override) => {
    const { input, prepared, ports } = scenario();
    ports.prepareObservation.mockResolvedValue({ ...prepared, ...override });

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({
      kind: 'unavailable',
    });

    expect(ports.reserveObservation).not.toHaveBeenCalled();
  });

  it('never observes a prepared envelope that changed across quota reservation', async () => {
    const { input, prepared, observe, consume, ports } = scenario();
    ports.reserveObservation.mockImplementation(async () => {
      prepared.observationId = RESULT;
      return { consume };
    });

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({
      kind: 'unavailable',
    });

    expect(observe).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
  });

  it('does not reserve quota when the sealed observation window has elapsed', async () => {
    const { input, prepared, observe, ports } = scenario();
    ports.prepareObservation.mockResolvedValueOnce({
      ...prepared,
      getAdmissionBudget: () => null,
    });
    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({ kind: 'unavailable' });
    expect(ports.reserveObservation).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();
  });

  it('narrows the observation reservation and rejects a late quota grant without send', async () => {
    const { input, prepared, consume, observe, ports } = scenario();
    const cutoff = performance.now() + 2_000;
    const isCurrent = vi.fn(() => true);
    ports.prepareObservation.mockImplementationOnce(
      async (_ticket, budget) => ({
        ...prepared,
        getAdmissionBudget: () => ({ ...budget, deadline: cutoff, isCurrent }),
      })
    );
    ports.reserveObservation.mockImplementationOnce(async () => {
      isCurrent.mockReturnValue(false);
      return { consume };
    });
    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({ kind: 'unavailable' });
    expect(ports.reserveObservation).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ deadline: cutoff })
    );
    expect(consume).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();
  });

  it.each([
    'missing',
    'late',
    'double',
    'throws',
    'denial',
    'async admission',
  ] as const)('cannot record a positive result with %s admission', async (reason) => {
    const { input, observe, consume, ports } = scenario();
    const decisions: boolean[] = [];
    if (reason === 'throws')
      consume.mockImplementation(() => {
        throw new Error('synchronous quota failure');
      });
    if (reason === 'denial') consume.mockReturnValue(false);
    if (reason === 'async admission') {
      consume.mockImplementation(
        () => Promise.reject(new Error('async quota failure')) as never
      );
    }
    observe.mockImplementation(async (_budget, admit) => {
      if (reason === 'late') await Promise.resolve();
      if (reason !== 'missing') decisions.push(admit());
      if (reason === 'double') decisions.push(admit());
      return true;
    });

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({
      kind: 'unavailable',
    });

    expect(decisions).toEqual(
      reason === 'missing' ? [] : reason === 'double' ? [true, false] : [false]
    );
    expect(consume).toHaveBeenCalledTimes(
      reason === 'missing' || reason === 'late' ? 0 : 1
    );
    expect(ports.recordObservation).not.toHaveBeenCalled();
  });

  it.each([
    'wall rollback',
    'monotonic rollback',
    'invalid clock',
    'cross deadline',
    'abort',
  ] as const)('denies synchronous admit after %s inside the quota callback', async (reason) => {
    const { clock, input, stop, observe, consume, ports } = scenario();
    const steady = vi
      .spyOn(performance, 'now')
      .mockReturnValue(input.budget.deadline - 60_000);
    const decisions: boolean[] = [];
    observe.mockImplementation(async (_budget, admit) => {
      decisions.push(admit());
      return true;
    });
    consume.mockImplementation(() => {
      switch (reason) {
        case 'wall rollback':
          clock.mockReturnValue(NOW - 1);
          break;
        case 'monotonic rollback':
          steady.mockReturnValue(input.budget.deadline - 60_001);
          break;
        case 'invalid clock':
          steady.mockReturnValue(Number.NaN);
          break;
        case 'cross deadline':
          steady.mockReturnValue(input.budget.deadline);
          break;
        case 'abort':
          stop.abort();
          break;
      }
      return true;
    });

    await expect(
      runJumiaPreflightProofObservation(input, ports)
    ).resolves.toEqual({
      kind: 'interrupted',
    });

    expect(decisions).toEqual([false]);
    expect(consume).toHaveBeenCalledOnce();
    expect(ports.recordObservation).not.toHaveBeenCalled();
  });
});
