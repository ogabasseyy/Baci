import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type SendPage,
  setup,
  terminalPage,
} from './run-jumia-preflight-page.test-fixtures';

describe('preparing the exact Jumia preflight page', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not reserve or send when preparation is pending and then aborted', async () => {
    const { controller, consume, reserve, preparePage, sendPage, run } =
      setup();
    preparePage.mockImplementationOnce(
      (request, { signal }) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => {
            resolve({ kind: 'prepared', request, send: sendPage });
          });
        })
    );
    const pending = run();
    controller.abort();
    await expect(pending).resolves.toEqual({ kind: 'defer' });
    expect(reserve).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
    expect(sendPage).not.toHaveBeenCalled();
  });

  it('refuses admission when the prepared send waits before requesting it', async () => {
    const { consume, sendPage, run } = setup();
    const outbound = vi.fn();
    sendPage.mockImplementationOnce(async (admit) => {
      await Promise.resolve();
      if (admit()) outbound();
      return { kind: 'success', body: terminalPage };
    });
    await expect(run()).resolves.toEqual({ kind: 'defer' });
    expect(consume).not.toHaveBeenCalled();
    expect(outbound).not.toHaveBeenCalled();
  });

  it.each([
    { merchantId: 'other-merchant' },
    { integrationId: 'other-integration' },
    { authorizationId: 'other-authorization' },
    { environment: 'production' as const },
    { businessClientCode: 'other-client' },
    { shopId: 'other-shop' },
    { sellerSku: 'other-sku' },
    { cursor: null },
  ])('defers a different prepared request before quota (%j)', async (drift) => {
    const { reserve, preparePage, sendPage, run } = setup();
    preparePage.mockImplementationOnce(async (request) => ({
      kind: 'prepared',
      request: { ...request, ...drift },
      send: sendPage,
    }));
    await expect(run()).resolves.toEqual({ kind: 'defer' });
    expect(reserve).not.toHaveBeenCalled();
    expect(sendPage).not.toHaveBeenCalled();
  });

  it('does not start a send if the prepared scope changes while awaiting quota', async () => {
    const { consume, reserve, preparePage, sendPage, run } = setup();
    preparePage.mockImplementationOnce(async (request) => {
      const preparedScope = { ...request };
      reserve.mockImplementationOnce(async () => {
        preparedScope.merchantId = 'other-merchant';
        return { consume };
      });
      return { kind: 'prepared', request: preparedScope, send: sendPage };
    });
    await expect(run()).resolves.toEqual({ kind: 'defer' });
    expect(consume).not.toHaveBeenCalled();
    expect(sendPage).not.toHaveBeenCalled();
  });

  it('does not substitute a different send after reserving for the prepared one', async () => {
    const { consume, reserve, preparePage, sendPage, run } = setup();
    const differentSend = vi.fn<SendPage>(async (admit) =>
      admit()
        ? { kind: 'success', body: terminalPage }
        : { kind: 'temporary-failure', phase: 'not-sent', reason: 'admission' }
    );
    preparePage.mockImplementationOnce(async (request) => {
      const prepared = { kind: 'prepared' as const, request, send: sendPage };
      reserve.mockImplementationOnce(async () => {
        prepared.send = differentSend;
        return { consume };
      });
      return prepared;
    });
    await expect(run()).resolves.toEqual({ kind: 'defer' });
    expect(consume).not.toHaveBeenCalled();
    expect(sendPage).not.toHaveBeenCalled();
    expect(differentSend).not.toHaveBeenCalled();
  });

  it('does not reserve quota when the sealed admission window has elapsed', async () => {
    const { reserve, preparePage, sendPage, run } = setup();
    preparePage.mockImplementationOnce(async (request) => ({
      kind: 'prepared',
      request,
      send: sendPage,
      getAdmissionBudget: () => null,
    }));
    await expect(run()).resolves.toEqual({ kind: 'defer' });
    expect(reserve).not.toHaveBeenCalled();
    expect(sendPage).not.toHaveBeenCalled();
  });

  it('uses the smaller admission deadline and does not send a late quota grant', async () => {
    const { consume, reserve, preparePage, sendPage, run } = setup();
    const cutoff = performance.now() + 10;
    const isCurrent = vi.fn(() => true);
    preparePage.mockImplementationOnce(async (request, budget) => ({
      kind: 'prepared',
      request,
      send: sendPage,
      getAdmissionBudget: () => ({ ...budget, deadline: cutoff, isCurrent }),
    }));
    reserve.mockImplementationOnce(async () => {
      isCurrent.mockReturnValue(false);
      return { consume };
    });
    await expect(run()).resolves.toEqual({ kind: 'defer' });
    expect(reserve).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ deadline: cutoff })
    );
    expect(consume).not.toHaveBeenCalled();
    expect(sendPage).not.toHaveBeenCalled();
  });
});
