import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { OxygenClientError } from '@/services/oxygen/errors';
import { OxygenCheckoutWorkflow } from './OxygenCheckoutWorkflow';
import { useOxygenWorkflow } from './use-oxygen-workflow';

jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), push: jest.fn() },
  Stack: { Screen: () => null },
  useIsFocused: () => true,
}));
jest.mock('@/services/analytics-core', () => ({
  trackEvent: jest.fn(),
}));
jest.mock('./use-oxygen-workflow', () => ({
  useOxygenWorkflow: jest.fn(),
}));
jest.mock('./use-oxygen-otp-completion', () => ({
  useOxygenOtpCompletion: () => null,
}));
jest.mock('./OxygenWorkflowBody', () => ({
  OxygenWorkflowBody: () => null,
}));

describe('OxygenCheckoutWorkflow recovery message presentation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('displays redacted provider_rejected explanation instead of generic fallback error', () => {
    jest.mocked(useOxygenWorkflow).mockReturnValue({
      snapshot: null,
      busy: false,
      capabilities: {} as never,
      error: new OxygenClientError(
        'provider_rejected',
        409,
        'unknown',
        'Date of birth does not match NIN record.'
      ),
      controller: {
        getState: jest.fn(),
        subscribe: jest.fn(() => () => undefined),
        initialize: jest.fn(async () => undefined),
        refresh: jest.fn(async () => undefined),
        execute: jest.fn(async () => undefined),
        recover: jest.fn(async () => undefined),
        dispose: jest.fn(),
      } as never,
      refresh: jest.fn(async () => undefined),
      execute: jest.fn(async () => undefined),
      recover: jest.fn(async () => undefined),
    });

    render(
      <OxygenCheckoutWorkflow
        orderId="order-4"
        context={{
          session: {
            userId: 'user-1',
            profile: { merchantId: 'm-1', storagePrefix: 'pfx' },
            client: {},
            workflow: jest.fn(),
          } as never,
          total: 100000,
          orderPaymentStatus: 'pending',
        }}
      />
    );

    expect(
      screen.getByText(
        'Date of birth does not match NIN record. Check your saved progress before trying again.'
      )
    ).toBeTruthy();
  });
});
it('rechecks the saved eligibility step after a timeout', async () => {
  const execute = jest.fn(async () => undefined);
  const refresh = jest.fn(async () => undefined);
  jest.mocked(useOxygenWorkflow).mockReturnValue({
    snapshot: {
      stage: 'eligibility_required',
      executionEnabled: true,
      pending: null,
      state: {
        validated: true,
        kyc: {
          phone_status: 'DONE',
          bvn_status: 'DONE',
          selfie_status: 'DONE',
        },
      },
    },
    controller: {},
    busy: false,
    capabilities: {},
    error: new OxygenClientError('eligibility_timeout', 409),
    execute,
    refresh,
  } as never);
  render(
    <OxygenCheckoutWorkflow
      orderId="order-4"
      context={{
        session: { profile: { merchantId: 'm-1' }, userId: 'user-1' } as never,
        total: 100000,
        orderPaymentStatus: 'pending',
      }}
    />
  );
  await act(async () => {
    fireEvent.press(
      screen.getByRole('button', { name: 'Check for an update' })
    );
  });
  expect(execute).toHaveBeenCalledWith({ action: 'refresh_eligibility' });
  expect(refresh).not.toHaveBeenCalled();
});
