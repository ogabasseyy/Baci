import { act, renderHook } from '@testing-library/react-native';
import { usePreventRemove } from 'expo-router/react-navigation';
import { recordOxygenSelfieDiagnostic } from './oxygen-selfie-diagnostics';
import { useOxygenHostedStep } from './use-oxygen-hosted-step';
import {
  setupHostedStep as setup,
  hostedStepSnapshot as snapshot,
} from './use-oxygen-hosted-step.test-support';

jest.mock('./oxygen-selfie-diagnostics', () => ({
  recordOxygenSelfieDiagnostic: jest.fn(),
}));

jest.mock('expo-router/react-navigation', () => ({
  usePreventRemove: jest.fn(),
}));
it('handles a navigator Back action by closing only the selfie surface', () => {
  const { options, execute, refresh } = setup(false);
  const { result } = renderHook(() => useOxygenHostedStep(options));
  expect(result.current.hosted).toBe('selfie');
  const guard = jest.mocked(usePreventRemove).mock.lastCall;
  expect(guard?.[0]).toBe(true);
  const back = guard?.[1];
  if (!back) throw new Error('Selfie back guard missing');
  act(() => back({ data: { action: { type: 'GO_BACK' } }, repeat: jest.fn() }));
  expect(result.current.hosted).toBeNull();
  expect(jest.mocked(usePreventRemove).mock.lastCall?.[0]).toBe(false);
  expect(execute).not.toHaveBeenCalled();
  expect(refresh).toHaveBeenCalledTimes(1);
});
it('automatically opens the selfie and closes only on canonical KYC confirmation', async () => {
  const { options, selfieStatus, execute } = setup(true);
  const { result, rerender } = renderHook(
    (props: Parameters<typeof useOxygenHostedStep>[0]) =>
      useOxygenHostedStep(props),
    { initialProps: options }
  );
  expect(result.current.hosted).toBe('selfie');
  await act(async () => result.current.refresh());
  expect(selfieStatus).toHaveBeenCalledWith(snapshot.workflowId);
  expect(execute).toHaveBeenCalledWith({ action: 'refresh_kyc' });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(result.current.hosted).toBe('selfie');
  rerender({
    ...options,
    snapshot: {
      ...snapshot,
      state: {
        ...snapshot.state,
        kyc: {
          selfie_status: 'DONE',
          bvn_status: 'DONE',
          phone_status: 'DONE',
          address_status: 'NOT_DONE',
          nin_status: 'NOT_DONE',
          bank_status: 'NOT_DONE',
        },
      },
    },
  });
  expect(result.current.hosted).toBeNull();
});
it('gives pending recovery priority over the hosted selfie and resumes the same workflow afterward', () => {
  const { options, execute } = setup(false);
  const { result, rerender } = renderHook(
    (props: Parameters<typeof useOxygenHostedStep>[0]) =>
      useOxygenHostedStep(props),
    { initialProps: options }
  );
  expect(result.current.hosted).toBe('selfie');
  rerender({
    ...options,
    disabled: true,
    snapshot: {
      ...snapshot,
      pending: {
        action: 'refresh_kyc',
        status: 'indeterminate',
        idempotencyKey: '33333333-3333-4333-8333-333333333333',
      },
    },
  });
  expect(result.current.hosted).toBeNull();
  expect(jest.mocked(usePreventRemove).mock.lastCall?.[0]).toBe(false);
  rerender(options);
  expect(result.current.hosted).toBe('selfie');
  expect(execute).not.toHaveBeenCalled();
});

it('does not advance KYC for an unconfirmed selfie, and does not reopen after Back', async () => {
  const { options, execute, refresh } = setup(false);
  const { result, rerender } = renderHook(
    (props: Parameters<typeof useOxygenHostedStep>[0]) =>
      useOxygenHostedStep(props),
    { initialProps: options }
  );
  await act(async () => result.current.refresh());
  expect(execute).not.toHaveBeenCalled();
  act(() => result.current.close());
  const renewed = {
    ...options.snapshot,
    state: {
      ...options.snapshot.state,
      selfieUrl: 'https://selfie.example/renewed',
    },
  };
  rerender({ ...options, snapshot: renewed });
  expect(result.current.hosted).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(1);
  act(() => result.current.open('selfie'));
  expect(result.current.hosted).toBe('selfie');
});
it('preserves the OTP success hold before opening an existing selfie link', () => {
  const { options, execute } = setup(false);
  const { result, rerender } = renderHook(
    (props: Parameters<typeof useOxygenHostedStep>[0]) =>
      useOxygenHostedStep(props),
    { initialProps: { ...options, disabled: true } }
  );
  expect(result.current.hosted).toBeNull();
  rerender(options);
  expect(result.current.hosted).toBe('selfie');
  expect(execute).not.toHaveBeenCalled();
});

it('retries a missing selfie link once after explicit recovery without retrying on ordinary renders', async () => {
  const { options, execute } = setup(false);
  const initialProps = {
    ...options,
    snapshot: {
      ...snapshot,
      state: { ...snapshot.state, selfieUrl: undefined },
    },
    selfieRetryAttempt: 0,
  };
  const { rerender } = renderHook(
    (props: typeof initialProps) => useOxygenHostedStep(props),
    { initialProps }
  );
  await act(async () => {});
  expect(execute).toHaveBeenCalledTimes(1);
  rerender({ ...initialProps, disabled: true });
  rerender({ ...initialProps });
  expect(execute).toHaveBeenCalledTimes(1);
  await act(async () => rerender({ ...initialProps, selfieRetryAttempt: 1 }));
  expect(execute.mock.calls).toEqual([
    [{ action: 'selfie_link' }],
    [{ action: 'selfie_link' }],
  ]);
});

it('opens payment once after the current approval and checks its status on return', async () => {
  const { options, execute, pollHostedStatus, refresh } = setup(false);
  const bookingReference = '33333333-3333-4333-8333-333333333333';
  const paymentUrl = 'https://payment.example/upfront';
  const approved = {
    ...options,
    paymentUrl,
    snapshot: {
      ...snapshot,
      stage: 'payment_required' as const,
      state: { bookingReference },
    },
  };
  const { result, rerender } = renderHook(
    (props: Parameters<typeof useOxygenHostedStep>[0]) =>
      useOxygenHostedStep(props),
    { initialProps: { ...approved, disabled: true } }
  );
  expect(result.current.hosted).toBeNull();
  act(() =>
    result.current.openApprovedPayment({
      workflowId: snapshot.workflowId,
      bookingReference,
    })
  );
  expect(result.current.hosted).toBeNull();
  rerender(approved);
  expect(result.current.hosted).toBe('payment');
  expect(result.current.paymentOpened).toBe(true);
  expect(execute).not.toHaveBeenCalled();
  await act(async () => result.current.refresh());
  expect(pollHostedStatus).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();

  act(() => result.current.close());
  expect(result.current.hosted).toBeNull();
  expect(execute).toHaveBeenCalledWith({ action: 'refresh_payment_setup' });
  rerender({ ...approved });
  expect(result.current.hosted).toBeNull();
  expect(execute).toHaveBeenCalledTimes(1);
});

it('records confirmed and pending status distinctly without logging provider payloads', async () => {
  jest.mocked(recordOxygenSelfieDiagnostic).mockClear();
  const { options, selfieStatus } = setup(false);
  const { result } = renderHook(() => useOxygenHostedStep(options));
  await act(async () => result.current.refresh());
  await act(async () => result.current.refresh());
  expect(recordOxygenSelfieDiagnostic).toHaveBeenCalledTimes(1);
  expect(recordOxygenSelfieDiagnostic).toHaveBeenLastCalledWith('pending');
  selfieStatus.mockResolvedValue({
    confirmed: true,
    checkedAt: '2026-11-30T12:00:00.000Z',
  });
  await act(async () => result.current.refresh());
  expect(recordOxygenSelfieDiagnostic).toHaveBeenLastCalledWith('confirmed');
});
it('records a status-read failure without claiming selfie rejection', async () => {
  jest.mocked(recordOxygenSelfieDiagnostic).mockClear();
  const { options, selfieStatus, execute } = setup(false);
  selfieStatus.mockRejectedValue(new Error('sensitive provider body'));
  const { result } = renderHook(() => useOxygenHostedStep(options));
  await act(async () => {
    await expect(result.current.refresh()).rejects.toThrow();
  });
  expect(recordOxygenSelfieDiagnostic).toHaveBeenCalledWith(
    'status_unavailable'
  );
  expect(execute).not.toHaveBeenCalled();
});

it('never dispatches selfie_link when snapshot carries selfieBlock existing_bvn', () => {
  const { options, execute } = setup(false);
  const { result } = renderHook(() =>
    useOxygenHostedStep({
      ...options,
      snapshot: {
        ...snapshot,
        selfieBlock: 'existing_bvn',
      },
    })
  );
  expect(result.current.hosted).toBeNull();
  expect(execute).not.toHaveBeenCalled();
});
