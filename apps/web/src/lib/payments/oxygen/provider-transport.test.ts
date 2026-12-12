import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { runWithOxygenCallBudget } from './call-budget';
import { createOxygenProvider } from './provider';

describe('Oxygen provider boundary', () => {
  it('uses the staging API and sends approval as multipart without activation', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const provider = createOxygenProvider({
      environment: 'staging',
      token: async () => 'private',
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        return Response.json({ status: 'APPROVED' });
      },
    });
    const form = new FormData();
    form.set('otp', '123456');
    expect(await provider.call('approve', form)).toEqual({
      status: 'APPROVED',
    });
    expect(calls[0].url).toBe(
      'https://staging-api.theoxygen.com/services/partners/v1/partner-loans/approve-loan'
    );
    expect(calls[0].init?.body).toBe(form);
    expect(new Headers(calls[0].init?.headers).has('content-type')).toBe(false);
  });
  it('rejects activation or arbitrary paths before getting credentials', async () => {
    const token = vi.fn();
    const fetcher = vi.fn();
    const provider = createOxygenProvider({
      environment: 'staging',
      token,
      fetch: fetcher,
    });
    // Runtime callers, including forged requests, cannot add an operation.
    await expect(provider.call('activate' as never, {})).rejects.toThrow(
      'Unsupported Oxygen operation'
    );
    expect(token).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('does not retry or expose provider errors', async () => {
    let calls = 0;
    const provider = createOxygenProvider({
      environment: 'staging',
      token: async () => 'private',
      fetch: async () => {
        calls++;
        return new Response('secret identity', { status: 400 });
      },
    });
    await expect(provider.call('kyc', {})).rejects.toThrow(
      'Oxygen request could not be confirmed'
    );
    expect(calls).toBe(1);
  });
});

it.each([
  [400, 'rejected'],
  [408, 'indeterminate'],
  [500, 'indeterminate'],
] as const)('classifies HTTP %s without retry', async (status, outcome) => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(new Response('private', { status }));
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'private',
    fetch: fetcher,
  });
  await expect(provider.call('book', {})).rejects.toMatchObject({ outcome });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('records login failure before sending as not sent', async () => {
  const fetcher = vi.fn();
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => {
      throw new Error('private');
    },
    fetch: fetcher,
  });
  await expect(provider.call('book', {})).rejects.toMatchObject({
    outcome: 'not_sent',
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it('loads banks with GET and resolves accounts with POST at fixed staging paths', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ Status: '00' }));
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'private',
    fetch: fetcher,
  });
  await provider.call('banks' as never, {});
  expect(fetcher).toHaveBeenCalledWith(
    expect.stringContaining('/v1/eligibility/banks'),
    expect.objectContaining({ method: 'GET', body: undefined })
  );
  fetcher.mockResolvedValue(Response.json({ success: true }));
  await provider.call('name_enquiry' as never, { bank_code: '001' });
  expect(fetcher).toHaveBeenLastCalledWith(
    expect.stringContaining('/v1/partner-loans/name-enquiry'),
    expect.objectContaining({ method: 'POST' })
  );
});

describe('Oxygen call budget deadline and abort enforcement', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects as not_sent without fetching or acquiring a token if budget is already expired', async () => {
    const token = vi.fn().mockResolvedValue('tok');
    const fetcher = vi.fn();
    const provider = createOxygenProvider({
      environment: 'staging',
      token,
      fetch: fetcher,
    });

    await expect(
      runWithOxygenCallBudget({ deadlineMs: Date.now() - 1 }, () =>
        provider.call('cancel', { loan_reference: 'loan-1' })
      )
    ).rejects.toMatchObject({
      outcome: 'not_sent',
      diagnostic: {
        kind: 'transport',
        outcome: 'not_sent',
        providerCode: 'timeout',
      },
    });
    expect(token).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('aborts waiting on a stalled token acquisition and never calls fetch', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
    const controller = new AbortController();
    const fetcher = vi.fn();
    const provider = createOxygenProvider({
      environment: 'staging',
      token: () => new Promise(() => {}),
      fetch: fetcher,
    });

    const pending = runWithOxygenCallBudget(
      { deadlineMs: Date.now() + 2_000, signal: controller.signal },
      () => provider.call('cancel', { loan_reference: 'loan-1' })
    );
    const assertion = expect(pending).rejects.toMatchObject({
      outcome: 'not_sent',
      diagnostic: {
        kind: 'transport',
        outcome: 'not_sent',
        providerCode: 'timeout',
      },
    });

    await vi.advanceTimersByTimeAsync(2_000);
    await assertion;
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('aborts waiting on a stalled token acquisition when the budget signal aborts', async () => {
    const controller = new AbortController();
    let tokenStarted!: () => void;
    const tokenStartedPromise = new Promise<void>((resolve) => {
      tokenStarted = resolve;
    });
    const fetcher = vi.fn();
    const provider = createOxygenProvider({
      environment: 'staging',
      token: () => {
        tokenStarted();
        return new Promise(() => {});
      },
      fetch: fetcher,
    });

    const pending = runWithOxygenCallBudget(
      { deadlineMs: Date.now() + 30_000, signal: controller.signal },
      () => provider.call('cancel', { loan_reference: 'loan-1' })
    );
    await tokenStartedPromise;
    controller.abort();

    await expect(pending).rejects.toMatchObject({
      outcome: 'not_sent',
      diagnostic: {
        kind: 'transport',
        outcome: 'not_sent',
        providerCode: 'timeout',
      },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rechecks deadline right before fetch so slow token completion never dispatches late', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
    const fetcher = vi.fn();
    const provider = createOxygenProvider({
      environment: 'staging',
      token: async () => {
        vi.advanceTimersByTime(5_000);
        return 'late-token';
      },
      fetch: fetcher,
    });

    await expect(
      runWithOxygenCallBudget({ deadlineMs: Date.now() + 4_000 }, () =>
        provider.call('cancel', { loan_reference: 'loan-1' })
      )
    ).rejects.toMatchObject({
      outcome: 'not_sent',
      diagnostic: {
        kind: 'transport',
        outcome: 'not_sent',
        providerCode: 'timeout',
      },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('aborts an in-flight fetch when the active budget signal aborts', async () => {
    const controller = new AbortController();
    let fetchStarted!: () => void;
    const fetchStartedPromise = new Promise<void>((resolve) => {
      fetchStarted = resolve;
    });
    const fetcher = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          fetchStarted();
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })
    );
    const provider = createOxygenProvider({
      environment: 'staging',
      token: async () => 'tok',
      fetch: fetcher,
    });

    const pending = runWithOxygenCallBudget(
      { deadlineMs: Date.now() + 30_000, signal: controller.signal },
      () => provider.call('cancel', { loan_reference: 'loan-1' })
    );
    await fetchStartedPromise;
    controller.abort();

    await expect(pending).rejects.toMatchObject({ outcome: 'indeterminate' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
