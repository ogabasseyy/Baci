import { describe, expect, it, vi } from 'vitest';

const mockLoginOxygenPartner = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('./transport', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    loginOxygenPartner: (...args: unknown[]) => mockLoginOxygenPartner(...args),
  };
});

import { runWithOxygenCallBudget } from './call-budget';
import { oxygenRuntimeProviderToken } from './runtime-provider-token-cache';

describe('oxygenRuntimeProviderToken', () => {
  it('runs shared login with an independent timeout without passing caller abort signal', async () => {
    mockLoginOxygenPartner.mockClear();
    const controller = new AbortController();
    mockLoginOxygenPartner.mockResolvedValueOnce({
      token: 'tok-1',
      issuedAtMs: Date.now(),
      expiresAtMs: Date.now() + 120_000,
    });

    await runWithOxygenCallBudget(
      { deadlineMs: Date.now() + 2_500, signal: controller.signal },
      async () => {
        const res = await oxygenRuntimeProviderToken({
          environment: 'staging',
          baseUrl: 'https://staging-api.theoxygen.com/services/partners',
          reference: 'ref-1',
          secret: 'sec-1',
        });
        expect(res.token).toBe('tok-1');
      }
    );

    expect(mockLoginOxygenPartner).toHaveBeenCalledWith(
      expect.objectContaining({
        timeoutMs: 30_000,
      }),
      expect.objectContaining({
        reference: 'ref-1',
      })
    );
    const depsArg = mockLoginOxygenPartner.mock.calls[0][0] as {
      signal?: AbortSignal;
      timeoutMs: number;
    };
    expect(depsArg.signal).toBeUndefined();
  });

  it('rejects with timeout error without calling loginOxygenPartner when budget is already aborted', async () => {
    mockLoginOxygenPartner.mockClear();
    const controller = new AbortController();
    controller.abort();

    await expect(
      runWithOxygenCallBudget({ signal: controller.signal }, () =>
        oxygenRuntimeProviderToken({
          environment: 'staging',
          baseUrl: 'https://staging-api.theoxygen.com/services/partners',
          reference: 'ref-2',
          secret: 'sec-2',
        })
      )
    ).rejects.toMatchObject({ code: 'timeout' });

    expect(mockLoginOxygenPartner).not.toHaveBeenCalled();
  });

  it('keeps shared login alive when the initiator aborts before a joiner completes', async () => {
    mockLoginOxygenPartner.mockClear();
    let resolveLogin!: (value: {
      token: string;
      issuedAtMs: number;
      expiresAtMs: number;
    }) => void;
    mockLoginOxygenPartner.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLogin = resolve;
        })
    );

    const initiatorController = new AbortController();
    const joinerController = new AbortController();
    const cfg = {
      environment: 'staging' as const,
      baseUrl: 'https://staging-api.theoxygen.com/services/partners',
      reference: 'ref-shared-initiator-abort',
      secret: 'sec-shared-1',
    };

    const initiatorPromise = runWithOxygenCallBudget(
      { signal: initiatorController.signal },
      () => oxygenRuntimeProviderToken(cfg)
    );
    const joinerPromise = runWithOxygenCallBudget(
      { signal: joinerController.signal },
      () => oxygenRuntimeProviderToken(cfg)
    );

    initiatorController.abort();
    await expect(initiatorPromise).rejects.toMatchObject({ code: 'timeout' });

    resolveLogin({
      token: 'shared-tok-1',
      issuedAtMs: Date.now(),
      expiresAtMs: Date.now() + 120_000,
    });
    await expect(joinerPromise).resolves.toMatchObject({
      token: 'shared-tok-1',
    });
    expect(mockLoginOxygenPartner).toHaveBeenCalledTimes(1);
  });

  it('keeps shared login alive when a joiner cancels or expires before the initiator completes', async () => {
    mockLoginOxygenPartner.mockClear();
    let resolveLogin!: (value: {
      token: string;
      issuedAtMs: number;
      expiresAtMs: number;
    }) => void;
    mockLoginOxygenPartner.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLogin = resolve;
        })
    );

    const initiatorController = new AbortController();
    const joinerController = new AbortController();
    const cfg = {
      environment: 'staging' as const,
      baseUrl: 'https://staging-api.theoxygen.com/services/partners',
      reference: 'ref-shared-joiner-abort',
      secret: 'sec-shared-2',
    };

    const initiatorPromise = runWithOxygenCallBudget(
      { signal: initiatorController.signal },
      () => oxygenRuntimeProviderToken(cfg)
    );
    const joinerPromise = runWithOxygenCallBudget(
      { signal: joinerController.signal },
      () => oxygenRuntimeProviderToken(cfg)
    );

    joinerController.abort();
    await expect(joinerPromise).rejects.toMatchObject({ code: 'timeout' });

    resolveLogin({
      token: 'shared-tok-2',
      issuedAtMs: Date.now(),
      expiresAtMs: Date.now() + 120_000,
    });
    await expect(initiatorPromise).resolves.toMatchObject({
      token: 'shared-tok-2',
    });
    expect(mockLoginOxygenPartner).toHaveBeenCalledTimes(1);
  });
});
