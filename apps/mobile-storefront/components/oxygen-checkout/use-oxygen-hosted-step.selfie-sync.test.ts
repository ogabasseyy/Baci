import { act, renderHook } from '@testing-library/react-native';
import { useOxygenHostedStep } from './use-oxygen-hosted-step';
import {
  hostedStepSnapshot,
  setupHostedStep,
} from './use-oxygen-hosted-step.test-support';

jest.mock('./oxygen-selfie-diagnostics', () => ({
  recordOxygenSelfieDiagnostic: jest.fn(),
}));

jest.mock('expo-router/react-navigation', () => ({
  usePreventRemove: jest.fn(),
}));

it('does not dispatch duplicate refresh_kyc across overlapping or repeated post-selfie checks', async () => {
  const { options, selfieStatus, execute } = setupHostedStep(true);
  let controllerSnapshot = options.snapshot;
  options.controller.getState = () => ({
    busy: false,
    error: null,
    capabilities: null,
    snapshot: controllerSnapshot,
  });
  execute.mockImplementationOnce(async () => {
    controllerSnapshot = {
      ...options.snapshot,
      version: 3,
      state: {
        ...options.snapshot.state,
        kyc: {
          selfie_status: 'DONE',
          bvn_status: 'DONE',
          phone_status: 'DONE',
          address_status: 'NOT_DONE',
          nin_status: 'NOT_DONE',
          bank_status: 'NOT_DONE',
        },
      },
    };
  });
  let resolveStatus!: (value: {
    confirmed: boolean;
    checkedAt: string;
  }) => void;
  selfieStatus.mockImplementationOnce(
    () =>
      new Promise<{ confirmed: boolean; checkedAt: string }>((resolve) => {
        resolveStatus = resolve;
      })
  );
  const { result } = renderHook(() => useOxygenHostedStep(options));

  let first!: Promise<void>;
  let second!: Promise<void>;
  await act(async () => {
    first = result.current.refresh();
    second = result.current.refresh();
  });
  await act(async () => {
    resolveStatus({
      confirmed: true,
      checkedAt: '2026-11-30T12:00:00.000Z',
    });
    await Promise.all([first, second]);
  });
  await act(async () => result.current.refresh());

  expect(selfieStatus).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledWith({ action: 'refresh_kyc' });
});

it('allows subsequent refresh_kyc retries if refresh_kyc succeeds while selfie_status is still PROCESSING', async () => {
  const { options, execute } = setupHostedStep(true);
  let controllerSnapshot = options.snapshot;
  options.controller.getState = () => ({
    busy: false,
    error: null,
    capabilities: null,
    snapshot: controllerSnapshot,
  });
  execute.mockImplementationOnce(async () => {
    controllerSnapshot = {
      ...options.snapshot,
      version: 3,
      state: {
        ...options.snapshot.state,
        kyc: {
          selfie_status: 'PROCESSING',
          bvn_status: 'DONE',
          phone_status: 'DONE',
          address_status: 'NOT_DONE',
          nin_status: 'NOT_DONE',
          bank_status: 'NOT_DONE',
        },
      },
    };
  });
  const { result } = renderHook(() => useOxygenHostedStep(options));

  await act(async () => result.current.refresh());
  await act(async () => result.current.refresh());

  expect(execute).toHaveBeenCalledTimes(2);
  expect(execute).toHaveBeenNthCalledWith(1, { action: 'refresh_kyc' });
  expect(execute).toHaveBeenNthCalledWith(2, { action: 'refresh_kyc' });
});

it('clears the selfie sync fence when the same workflow transitions from DONE back to NOT_DONE', async () => {
  const { options, selfieStatus, execute } = setupHostedStep(true);
  const doneSnapshot = {
    ...hostedStepSnapshot,
    version: 3,
    state: {
      ...hostedStepSnapshot.state,
      kyc: {
        selfie_status: 'DONE' as const,
        bvn_status: 'DONE' as const,
        phone_status: 'DONE' as const,
        address_status: 'NOT_DONE' as const,
        nin_status: 'NOT_DONE' as const,
        bank_status: 'NOT_DONE' as const,
      },
    },
  };
  let controllerSnapshot = options.snapshot;
  options.controller.getState = () => ({
    busy: false,
    error: null,
    capabilities: null,
    snapshot: controllerSnapshot,
  });
  execute.mockImplementation(async () => {
    controllerSnapshot = doneSnapshot;
  });

  const { result, rerender } = renderHook(
    (props: Parameters<typeof useOxygenHostedStep>[0]) =>
      useOxygenHostedStep(props),
    { initialProps: options }
  );

  await act(async () => result.current.refresh());
  expect(execute).toHaveBeenCalledTimes(1);

  rerender({ ...options, snapshot: doneSnapshot });
  expect(result.current.hosted).toBeNull();

  const regressedSnapshot = {
    ...hostedStepSnapshot,
    version: 4,
    state: {
      ...hostedStepSnapshot.state,
      kyc: {
        ...doneSnapshot.state.kyc,
        selfie_status: 'NOT_DONE' as const,
      },
    },
  };
  controllerSnapshot = regressedSnapshot;
  rerender({ ...options, snapshot: regressedSnapshot });
  act(() => result.current.open('selfie'));

  await act(async () => result.current.refresh());

  expect(selfieStatus).toHaveBeenCalledTimes(2);
  expect(execute).toHaveBeenCalledTimes(2);
});
