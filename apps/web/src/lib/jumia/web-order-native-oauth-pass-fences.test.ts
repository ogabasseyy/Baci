import { afterEach, describe, expect, it, vi } from 'vitest';
import { id } from './web-order-native-oauth-effects.test-helpers';
import {
  run,
  setup,
  unresolved,
} from './web-order-native-oauth-pass.test-helpers';

afterEach(() => {
  vi.useRealTimers();
});

describe('native OAuth pass authority fences', () => {
  it.each([
    'provisional',
    'crossed-window',
    'wrong-mode',
  ] as const)('does not load credentials for %s nomination', async (kind) => {
    const job = setup();
    const { selection } = job;
    expect(
      await run(job, {
        status: kind === 'provisional' ? 'pending' : 'committed',
        mode: kind === 'wrong-mode' ? 'retry' : 'first',
        selection:
          kind === 'crossed-window'
            ? { ...selection, windowId: id(9) }
            : selection,
      })
    ).toBe(false);
    expect(job.ports.loadCredential).not.toHaveBeenCalled();
    expect(job.ports.reserveVendorSlot).not.toHaveBeenCalled();
  });

  it('holds a changed credential authority before reserving provider quota', async () => {
    const job = setup();
    job.ports.loadCredential.mockImplementationOnce(async (scope) => ({
      scope: { ...scope, merchantId: id(9) },
      version: '8',
      accessToken: 'synthetic-order-token',
      tokenExpiresAt: Date.now() + 3_600_000,
    }));
    expect(await run(job)).toBe(false);
    expect(job.ports.reserveVendorSlot).not.toHaveBeenCalled();
  });

  it('does not consume quota or send if revoked during reservation', async () => {
    const job = setup();
    const consume = vi.fn(() => true);
    job.ports.reserveVendorSlot.mockImplementationOnce(async () => {
      job.current.mockReturnValue(false);
      return { consume };
    });
    expect(await run(job)).toBe(false);
    expect(consume).not.toHaveBeenCalled();
    expect(job.ports.sendVendorRead).not.toHaveBeenCalled();
  });

  it('does not attest a provider response returned after the issued deadline', async () => {
    const job = setup();
    const request = job.ports.sendVendorRead.getMockImplementation();
    job.ports.sendVendorRead.mockImplementationOnce(async (...args) => {
      const reply = await request?.(...args);
      vi.setSystemTime(job.selection.expiresAt + 1);
      if (!reply) throw Error('No synthetic listing response');
      return reply;
    });
    expect(await run(job)).toBe(false);
    expect(job.ports.acquireSession).not.toHaveBeenCalled();
  });

  it('does not commit a provisional import after revocation', async () => {
    const job = setup();
    job.sqlValues.set('import', () => {
      job.current.mockReturnValue(false);
      return { canonicalId: id(6), jumiaOrderId: 'ng-order' };
    });
    expect(await run(job)).toBe(false);
    expect(job.events.at(-1)).toBe('select:import');
    expect(job.dispositions.at(-1)).toBe('discard');
  });

  it('does not record late sender success after the nomination is revoked', async () => {
    const job = setup();
    job.ports.sendNotification.mockImplementationOnce(async () => {
      job.current.mockReturnValue(false);
      return true;
    });
    expect(await run(job)).toBe(false);
    expect(job.ports.sendNotification).toHaveBeenCalledTimes(1);
    expect(job.queries.map(({ phase }) => phase)).toEqual([
      'attest',
      'import',
      'claim',
    ]);
  });

  it('cancels a hanging credential load without dispatching anything afterward', async () => {
    const job = setup();
    const entered = Promise.withResolvers<void>();
    job.ports.loadCredential.mockImplementationOnce(() => {
      entered.resolve();
      return unresolved;
    });
    const pass = run(job);
    await entered.promise;
    job.controller.abort();
    expect(await pass).toBe(false);
    expect(job.ports.reserveVendorSlot).not.toHaveBeenCalled();
    expect(job.ports.acquireSession).not.toHaveBeenCalled();
  });
});
