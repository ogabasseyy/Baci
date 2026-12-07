import type { OxygenRuntimeSnapshot } from '@baci/shared/oxygen';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { trackEvent } from '@/services/analytics-core';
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
let mockFormStage = 'identity';
jest.mock('./OxygenWorkflowBody', () => ({
  OxygenWorkflowBody: ({
    onStageChange,
  }: {
    onStageChange?: (stage: string) => void;
  }) => {
    const React = require('react');
    React.useEffect(() => {
      onStageChange?.(mockFormStage);
    });
    return null;
  },
}));

describe('OxygenCheckoutWorkflow telemetry lifecycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFormStage = 'identity';
  });

  it('tracks opened, AppState page_left, deduped stage_reached, and closed with active form stage', () => {
    let appStateListener: ((state: AppStateStatus) => void) | undefined;
    const remove = jest.fn();
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        appStateListener = listener as (state: AppStateStatus) => void;
        return { remove };
      });
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      value: 'active',
    });

    const controller = {
      getState: jest.fn(),
      subscribe: jest.fn(() => () => undefined),
      initialize: jest.fn(async () => undefined),
      refresh: jest.fn(async () => undefined),
      execute: jest.fn(async () => undefined),
      recover: jest.fn(async () => undefined),
      dispose: jest.fn(),
    };
    const snapshot = {
      workflowId: 'wf-1',
      version: 1,
      stage: 'application_required',
      executionEnabled: true,
      pending: null,
      state: {
        eligible: null,
        validated: false,
        paymentComplete: false,
        setupComplete: false,
      },
    } as unknown as OxygenRuntimeSnapshot;

    jest.mocked(useOxygenWorkflow).mockReturnValue({
      snapshot,
      busy: false,
      capabilities: {} as never,
      error: null,
      controller: controller as never,
      refresh: controller.refresh,
      execute: controller.execute,
      recover: controller.recover,
    });

    const { rerender, unmount } = render(
      <OxygenCheckoutWorkflow
        orderId="order-1"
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

    mockFormStage = 'bank';
    rerender(
      <OxygenCheckoutWorkflow
        orderId="order-1"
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
    rerender(
      <OxygenCheckoutWorkflow
        orderId="order-1"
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

    appStateListener?.('background');
    unmount();

    expect(trackEvent).toHaveBeenCalledWith('oxygen_application_opened', {
      order_id: 'order-1',
      provider: 'oxygen',
      stage: 'identity',
    });
    expect(
      jest
        .mocked(trackEvent)
        .mock.calls.filter(
          ([name]) => name === 'oxygen_application_stage_reached'
        )
    ).toHaveLength(2);
    expect(trackEvent).toHaveBeenCalledWith('oxygen_application_page_left', {
      order_id: 'order-1',
      provider: 'oxygen',
      stage: 'bank',
    });
    expect(trackEvent).toHaveBeenCalledWith('oxygen_application_closed', {
      order_id: 'order-1',
      provider: 'oxygen',
      stage: 'bank',
    });
    expect(remove).toHaveBeenCalled();
  });

  it('tracks load_failed once when initialization fails without a snapshot', () => {
    jest.mocked(useOxygenWorkflow).mockReturnValue({
      snapshot: null,
      busy: false,
      capabilities: null,
      error: new Error('network') as never,
      controller: null,
      refresh: undefined,
      execute: undefined,
      recover: undefined,
    });

    const { rerender } = render(
      <OxygenCheckoutWorkflow
        orderId="order-2"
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

    rerender(
      <OxygenCheckoutWorkflow
        orderId="order-2"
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
      jest
        .mocked(trackEvent)
        .mock.calls.filter(
          ([name]) => name === 'oxygen_application_load_failed'
        )
    ).toHaveLength(1);
  });

  it('tracks activated stage even when controller is present and OxygenWorkflowBody unmounts', () => {
    const controller = {
      getState: jest.fn(),
      subscribe: jest.fn(() => () => undefined),
      initialize: jest.fn(async () => undefined),
      refresh: jest.fn(async () => undefined),
      execute: jest.fn(async () => undefined),
      recover: jest.fn(async () => undefined),
      dispose: jest.fn(),
    };
    const snapshot = {
      workflowId: 'wf-1',
      version: 1,
      stage: 'activated',
      executionEnabled: true,
      pending: null,
      state: {
        eligible: true,
        validated: true,
        paymentComplete: true,
        setupComplete: true,
      },
    } as unknown as OxygenRuntimeSnapshot;

    jest.mocked(useOxygenWorkflow).mockReturnValue({
      snapshot,
      busy: false,
      capabilities: {} as never,
      error: null,
      controller: controller as never,
      refresh: controller.refresh,
      execute: controller.execute,
      recover: controller.recover,
    });

    const { unmount } = render(
      <OxygenCheckoutWorkflow
        orderId="order-3"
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
    unmount();

    expect(trackEvent).toHaveBeenCalledWith(
      'oxygen_application_stage_reached',
      {
        order_id: 'order-3',
        provider: 'oxygen',
        stage: 'activated',
      }
    );
    expect(trackEvent).toHaveBeenCalledWith('oxygen_application_closed', {
      order_id: 'order-3',
      provider: 'oxygen',
      stage: 'activated',
    });
  });

  it('renders terminal existing-BVN error state without Check for an update and wires exit actions', () => {
    const { router } = jest.requireMock('expo-router') as {
      router: { replace: jest.Mock; push: jest.Mock };
    };
    jest.mocked(useOxygenWorkflow).mockReturnValue({
      snapshot: {
        workflowId: 'wf-1',
        stage: 'kyc_required',
        version: 1,
        environment: 'staging',
        executionEnabled: true,
        selfieBlock: 'existing_bvn',
        state: { validated: true },
        checkoutAddress: {},
        checkoutPhone: '',
        approvalOtpReady: false,
        activationEnabled: false,
        settlementEnabled: false,
      } as OxygenRuntimeSnapshot,
      busy: false,
      capabilities: {
        schemaVersion: 1,
        environment: 'staging',
        authOrigin: 'https://auth.example.test',
        merchant: { id: 'm-1', slug: 'shop' },
        mobileEnabled: true,
        reason: null,
        hostedOrigins: [],
        selfieOrigins: [],
      },
      error: new OxygenClientError('existing_bvn', 409, 'not_dispatched'),
      refresh: jest.fn(),
      execute: jest.fn(),
      recover: jest.fn(),
      controller: null,
    });

    render(
      <OxygenCheckoutWorkflow
        orderId="order-bvn"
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
      screen.getByText('Verification can’t be completed here')
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Check for an update' })
    ).toBeNull();
    fireEvent.press(
      screen.getByRole('button', { name: 'Choose another payment method' })
    );
    expect(router.replace).toHaveBeenCalledWith('/checkout');
    fireEvent.press(screen.getByRole('button', { name: 'View my orders' }));
    expect(router.push).toHaveBeenCalledWith('/orders');
    fireEvent.press(screen.getByRole('button', { name: 'Contact support' }));
    expect(router.push).toHaveBeenCalledWith('/faq');
  });
});
