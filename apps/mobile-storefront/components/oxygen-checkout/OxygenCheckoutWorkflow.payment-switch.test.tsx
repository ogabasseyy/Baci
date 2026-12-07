import type { OxygenRuntimeSnapshot } from '@baci/shared/oxygen';
import { fireEvent, render, screen } from '@testing-library/react-native';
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
let mockSwitchingPayment = false;
jest.mock('./OxygenOrderPaymentSwitch', () => ({
  OxygenOrderPaymentSwitch: ({
    orderId,
    payableTotal,
    onBack,
  }: {
    orderId: string;
    payableTotal: number;
    onBack: () => void;
  }) => {
    const { Pressable, Text, View } = require('react-native');
    mockSwitchingPayment = true;
    return (
      <View testID="oxygen-payment-switch">
        <Text>{`Switch payment for ${orderId} (${payableTotal})`}</Text>
        <Pressable accessibilityRole="button" onPress={onBack}>
          <Text>Back to Oxygen</Text>
        </Pressable>
      </View>
    );
  },
}));
jest.mock('./OxygenWorkflowBody', () => ({
  OxygenWorkflowBody: () => null,
}));

describe('OxygenCheckoutWorkflow existing-BVN payment switch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSwitchingPayment = false;
  });

  it('opens the order-bound payment switcher without losing the saved order on existing_bvn', () => {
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
    expect(router.replace).not.toHaveBeenCalledWith('/checkout');
    expect(screen.getByTestId('oxygen-payment-switch')).toBeTruthy();
    expect(
      screen.getByText('Switch payment for order-bvn (100000)')
    ).toBeTruthy();
    expect(mockSwitchingPayment).toBe(true);

    fireEvent.press(screen.getByRole('button', { name: 'Back to Oxygen' }));
    fireEvent.press(screen.getByRole('button', { name: 'View my orders' }));
    expect(router.push).toHaveBeenCalledWith('/orders');
    fireEvent.press(screen.getByRole('button', { name: 'Contact support' }));
    expect(router.push).toHaveBeenCalledWith('/faq');
  });
});
