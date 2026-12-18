import { describe, expect, it, vi } from 'vitest';
import { loadNigeriaRecoveryPin } from './load-nigeria-recovery-pin';

describe('loadNigeriaRecoveryPin', () => {
  it('resolves isNigeriaRecoveryPin promptly when not aborted', async () => {
    const controller = new AbortController();
    const fakeFn = vi.fn(() => true);

    const fn = await loadNigeriaRecoveryPin(controller.signal, async () => ({
      isNigeriaRecoveryPin: fakeFn,
    }));

    expect(fn).toBe(fakeFn);
  });

  it('rejects immediately with AbortError if the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const importer = vi.fn();

    await expect(
      loadNigeriaRecoveryPin(controller.signal, importer)
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(importer).not.toHaveBeenCalled();
  });

  it('rejects with AbortError when aborted while import is pending and swallows late rejection', async () => {
    const controller = new AbortController();
    let rejectImport!: (reason?: unknown) => void;
    const pendingImport = new Promise<
      typeof import('./is-nigeria-recovery-pin')
    >((_, reject) => {
      rejectImport = reject;
    });

    const loadPromise = loadNigeriaRecoveryPin(
      controller.signal,
      () => pendingImport
    );
    controller.abort();

    await expect(loadPromise).rejects.toMatchObject({ name: 'AbortError' });

    rejectImport(new Error('late chunk failure'));
    await Promise.resolve();
  });
});
