import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { trackEvent } from '@/services/analytics-core';
import { useOxygenHomeResume } from './use-oxygen-home-resume';

const mockRpc = jest.fn();
const mockGetSession = jest.fn();
jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
    },
    rpc: (...args: unknown[]) => ({
      abortSignal: (signal: AbortSignal) => mockRpc(...args, signal),
    }),
  },
}));
jest.mock('@/services/analytics-core', () => ({ trackEvent: jest.fn() }));

const saved = {
  orderId: '31cd30e7-aa70-46ac-b0f1-f895213691c1',
  needsBankLink: true,
};
const originalState = AppState.currentState;

beforeEach(() => {
  jest.useFakeTimers();
  AppState.currentState = 'active';
  jest.mocked(AppState.addEventListener).mockClear();
  jest.mocked(trackEvent).mockClear();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({
    data: { session: { access_token: 'jwt-token' } },
    error: null,
  });
  mockRpc.mockReset();
});

afterEach(() => {
  AppState.currentState = originalState;
  jest.useRealTimers();
});

async function advance(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

it('waits before the first scoped lookup and accepts only valid application data', async () => {
  mockRpc.mockResolvedValue({ data: saved });
  const { result } = renderHook(() =>
    useOxygenHomeResume('merchant', 'staging')
  );
  await advance(399);
  expect(mockRpc).not.toHaveBeenCalled();
  await advance(1);
  expect(mockRpc).toHaveBeenCalledWith(
    'oxygen_home_resume',
    {
      p_merchant_id: 'merchant',
      p_environment: 'staging',
    },
    expect.any(AbortSignal)
  );
  expect(result.current).toEqual(saved);
});

it('clears its current result as the app returns and reads fresh eligibility', async () => {
  mockRpc
    .mockResolvedValueOnce({ data: saved })
    .mockResolvedValueOnce({ data: null });
  const { result } = renderHook(() =>
    useOxygenHomeResume('merchant', 'staging')
  );
  await advance(400);
  expect(result.current).toEqual(saved);
  const listener = jest.mocked(AppState.addEventListener).mock.lastCall?.[1];
  if (!listener) throw new Error('Missing foreground listener');
  act(() => {
    listener('background');
    listener('active');
  });
  expect(result.current).toBeNull();
  await advance(400);
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(result.current).toBeNull();
});

it('aborts an active lookup on unmount and ignores its eventual result', async () => {
  let complete!: (value: { data: typeof saved }) => void;
  const pending = new Promise<{ data: typeof saved }>((resolve) => {
    complete = resolve;
  });
  mockRpc.mockReturnValueOnce(pending);
  const { result, unmount } = renderHook(() =>
    useOxygenHomeResume('merchant', 'staging')
  );
  await advance(400);
  const signal: AbortSignal = mockRpc.mock.calls[0]?.[2];
  expect(signal.aborted).toBe(false);
  unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => complete({ data: saved }));
  expect(result.current).toBeNull();
  expect(trackEvent).not.toHaveBeenCalled();
});

it('recovers from one failed request without reporting an outage', async () => {
  mockRpc
    .mockRejectedValueOnce(new Error('Temporary error'))
    .mockResolvedValueOnce({ data: saved });
  const { result } = renderHook(() =>
    useOxygenHomeResume('merchant', 'staging')
  );
  await advance(1399);
  expect(result.current).toBeNull();
  expect(mockRpc).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(result.current).toEqual(saved);
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(trackEvent).not.toHaveBeenCalled();
});

it('reports the exhausted retry once with error_category without logging the error', async () => {
  mockRpc.mockResolvedValue({ error: { message: 'Offline' } });
  const { result } = renderHook(() =>
    useOxygenHomeResume('merchant', 'production')
  );
  await advance(5000);
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(result.current).toBeNull();
  expect(jest.mocked(trackEvent).mock.calls).toEqual([
    [
      'oxygen_home_resume_lookup_failed',
      { error_category: 'network', reason: 'request_failed' },
    ],
  ]);
});

it('distinguishes a malformed result from having no saved application', async () => {
  mockRpc
    .mockResolvedValueOnce({ data: null })
    .mockResolvedValue({ data: { orderId: 'unexpected provider error' } });
  const { result } = renderHook(() =>
    useOxygenHomeResume('merchant', 'production')
  );
  await advance(400);
  expect(result.current).toBeNull();
  expect(trackEvent).not.toHaveBeenCalled();

  const listener = jest.mocked(AppState.addEventListener).mock.lastCall?.[1];
  if (!listener) throw new Error('Missing foreground listener');
  act(() => listener('active'));
  await advance(1400);
  expect(mockRpc).toHaveBeenCalledTimes(3);
  expect(result.current).toBeNull();
  expect(jest.mocked(trackEvent).mock.calls).toEqual([
    [
      'oxygen_home_resume_lookup_failed',
      { error_category: 'parse', reason: 'invalid_response' },
    ],
  ]);
});

it('skips the RPC when getSession has no active access_token', async () => {
  mockGetSession.mockResolvedValue({
    data: { session: null },
    error: null,
  });
  const { result } = renderHook(() =>
    useOxygenHomeResume('merchant', 'production')
  );
  await advance(5000);
  expect(mockGetSession).toHaveBeenCalledTimes(1);
  expect(mockRpc).not.toHaveBeenCalled();
  expect(result.current).toBeNull();
  expect(trackEvent).not.toHaveBeenCalled();
});

it.each([
  Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }),
  { message: 'Fetch request has been canceled' },
])('retries unrequested transport abort/cancel errors (%p) and recovers', async (transportError) => {
  mockRpc
    .mockResolvedValueOnce({ error: transportError })
    .mockResolvedValueOnce({ data: saved });
  const { result } = renderHook(() =>
    useOxygenHomeResume('merchant', 'production')
  );
  await advance(1400);
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(result.current).toEqual(saved);
  expect(trackEvent).not.toHaveBeenCalled();
});

it('reports persistent unrequested transport cancellations as network errors after retry', async () => {
  mockRpc.mockResolvedValue({
    error: { message: 'Fetch request has been canceled' },
  });
  const { result } = renderHook(() =>
    useOxygenHomeResume('merchant', 'production')
  );
  await advance(5000);
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(result.current).toBeNull();
  expect(jest.mocked(trackEvent).mock.calls).toEqual([
    [
      'oxygen_home_resume_lookup_failed',
      { error_category: 'network', reason: 'request_failed' },
    ],
  ]);
});

it('suppresses telemetry when aborted by unmount', async () => {
  let rejectLookup!: (error: unknown) => void;
  const pending = new Promise<{ data: typeof saved }>((_, reject) => {
    rejectLookup = reject;
  });
  mockRpc.mockReturnValueOnce(pending);
  const { result, unmount } = renderHook(() =>
    useOxygenHomeResume('merchant', 'production')
  );
  await advance(400);
  unmount();
  await act(async () =>
    rejectLookup(
      Object.assign(new Error('The operation was aborted'), {
        name: 'AbortError',
      })
    )
  );
  expect(mockRpc).toHaveBeenCalledTimes(1);
  expect(result.current).toBeNull();
  expect(trackEvent).not.toHaveBeenCalled();
});

it('classifies timeout errors under error_category timeout', async () => {
  mockRpc.mockRejectedValue(
    Object.assign(new Error('Request timed out after 10000ms'), {
      name: 'TimeoutError',
    })
  );
  const { result } = renderHook(() =>
    useOxygenHomeResume('merchant', 'production')
  );
  await advance(5000);
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(result.current).toBeNull();
  expect(jest.mocked(trackEvent).mock.calls).toEqual([
    [
      'oxygen_home_resume_lookup_failed',
      { error_category: 'timeout', reason: 'request_failed' },
    ],
  ]);
});
