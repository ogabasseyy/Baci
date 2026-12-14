import { fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import {
  buildSdkClaimBridgeUrl,
  fetchOrderAssuranceSummary,
} from '@/components/assurance/assurance-api';
import {
  OrderDetailsAssuranceSection,
  openOrderSdkClaimWebFlow,
} from './OrderDetailsAssuranceModals';
import type { OrderDetailsInsurancePolicy } from './OrderDetailsInsuranceCard.types';
import type { OrderDetails } from './OrderDetailsScreen.types';

jest.mock('./OrderDetailsInsuranceCard', () => ({
  OrderDetailsInsuranceCard: ({
    onFileClaimFallback,
  }: {
    onFileClaimFallback?: () => void;
  }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable
        testID="mock-insurance-card-claim"
        onPress={onFileClaimFallback}
      >
        <Text>Insurance Card</Text>
      </Pressable>
    );
  },
}));

jest.mock('./OrderDetailsInsuranceCard.primitives', () => ({
  OptionBActivationCard: () => null,
}));

jest.mock('@/components/assurance/assurance-api', () => ({
  buildSdkClaimBridgeUrl: jest.fn((token?: string | null) =>
    token ? `https://ogabassey.com/insurance/sdk-claim?token=${token}` : null
  ),
  fetchOrderAssuranceSummary: jest.fn(),
}));

jest.mock('./order-details-data', () => ({
  resolveOrderActivatableItem: jest.fn(),
}));

jest.mock('@/components/assurance/AssuranceActivationModal', () => ({
  AssuranceActivationModal: () => null,
}));

jest.mock('@/components/assurance/AssuranceFlowWebViewModal', () => ({
  AssuranceFlowWebViewModal: ({
    visible,
    url,
    title,
  }: {
    visible: boolean;
    url: string | null;
    title?: string;
  }) => {
    const { Text } = require('react-native');
    if (!visible) return null;
    return <Text>{`${title ?? ''}:${url ?? ''}`}</Text>;
  },
}));

const mockFetchSummary = jest.mocked(fetchOrderAssuranceSummary);
const mockBuildBridgeUrl = jest.mocked(buildSdkClaimBridgeUrl);

describe('OrderDetailsAssuranceModals claim flows', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('selects the exact preferredPolicyId claim flow when an order has multiple policies', async () => {
    mockFetchSummary.mockResolvedValueOnce({
      policies: [
        {
          id: 'pol-1',
          claimLink: 'https://mycover.ai/claim/pol-1',
          sdkClaimToken: 'tok-1',
        },
        {
          id: 'pol-2',
          claimLink: null,
          sdkClaimToken: 'tok-2',
        },
      ],
    } as never);
    const onOpen = jest.fn();

    await openOrderSdkClaimWebFlow('order-1', onOpen, 'pol-2');

    expect(mockBuildBridgeUrl).toHaveBeenCalledWith('tok-2');
    expect(onOpen).toHaveBeenCalledWith({
      url: 'https://ogabassey.com/insurance/sdk-claim?token=tok-2',
      title: 'Report Damage / Claim',
    });
  });

  it('alerts when the preferred policy is missing or has no claim URL/token', async () => {
    mockFetchSummary.mockResolvedValueOnce({
      policies: [
        {
          id: 'pol-other',
          claimLink: 'https://mycover.ai/claim/pol-other',
          sdkClaimToken: 'tok-other',
        },
      ],
    } as never);
    const onOpen = jest.fn();

    await openOrderSdkClaimWebFlow('order-1', onOpen, 'pol-missing');

    expect(onOpen).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith(
      'Ogabassey Assurance',
      'Claim window is unavailable right now. Please contact support.'
    );
  });

  it('alerts when fetching order assurance summary rejects', async () => {
    mockFetchSummary.mockRejectedValueOnce(new Error('Network offline'));
    const onOpen = jest.fn();

    await openOrderSdkClaimWebFlow('order-1', onOpen, 'pol-1');

    expect(onOpen).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith(
      'Ogabassey Assurance',
      'Network offline'
    );
  });

  it('wires OrderDetailsAssuranceSection claim fallback using insurancePolicy.id', async () => {
    mockFetchSummary.mockResolvedValueOnce({
      policies: [
        { id: 'pol-1', claimLink: null, sdkClaimToken: 'tok-1' },
        {
          id: 'pol-2',
          claimLink: 'https://mycover.ai/claim/pol-2',
          sdkClaimToken: null,
        },
      ],
    } as never);

    render(
      <OrderDetailsAssuranceSection
        colors={{ card: '#fff', text: '#111', textSecondary: '#666' }}
        insurancePolicy={{ id: 'pol-2' } as OrderDetailsInsurancePolicy}
        onContactSupport={jest.fn()}
        onRefresh={jest.fn()}
        order={
          {
            id: 'order-1',
            shipping_status: 'delivered',
            payment_status: 'paid',
            items: [{ id: 'item-1', has_assurance: true }],
          } as unknown as OrderDetails
        }
      />
    );

    fireEvent.press(screen.getByTestId('mock-insurance-card-claim'));
    await expect(
      screen.findByText('Report Damage / Claim:https://mycover.ai/claim/pol-2')
    ).resolves.toBeTruthy();
  });
});
