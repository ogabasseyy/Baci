import { fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import type { ActivatableAssuranceItem } from '@/components/assurance/assurance-api';
import {
  buildSdkClaimBridgeUrl,
  fetchOrderAssuranceSummary,
} from '@/components/assurance/assurance-api';
import {
  OrderDetailsAssuranceModals,
  OrderDetailsAssuranceSection,
  openOrderSdkClaimWebFlow,
  promptOrderAssuranceActivation,
} from './OrderDetailsAssuranceModals';
import type { OrderDetailsInsurancePolicy } from './OrderDetailsInsuranceCard.types';
import type { OrderDetails } from './OrderDetailsScreen.types';
import { resolveOrderActivatableItem } from './order-details-data';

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
  OptionBActivationCard: ({
    onActivateProtection,
  }: {
    onActivateProtection?: () => void;
  }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable
        testID="mock-option-b-activation-card"
        onPress={onActivateProtection}
      >
        <Text>Activate Remaining Protection</Text>
      </Pressable>
    );
  },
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
  AssuranceActivationModal: ({
    item,
    visible,
    onActivated,
  }: {
    item: ActivatableAssuranceItem;
    visible: boolean;
    onActivated: (inspectionLink?: string | null) => void;
  }) => {
    const { Pressable, Text } = require('react-native');
    if (!visible) return null;
    return (
      <Pressable
        testID="mock-activation-modal"
        onPress={() => onActivated('https://inspect.mycover.ai/item-2')}
      >
        <Text>{item.name}</Text>
      </Pressable>
    );
  },
}));

jest.mock('./OrderDetailsInsuranceCard.primitives', () => ({
  OptionBActivationCard: ({
    onActivateProtection,
  }: {
    onActivateProtection?: () => void;
  }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable
        testID="mock-option-b-activation-card"
        onPress={onActivateProtection}
      >
        <Text>Activate Remaining Protection</Text>
      </Pressable>
    );
  },
}));

jest.mock('@/components/assurance/AssuranceFlowWebViewModal', () => ({
  AssuranceFlowWebViewModal: ({
    visible,
    url,
    title,
    onClose,
    onCompleted,
  }: {
    visible: boolean;
    url: string | null;
    title?: string;
    onClose: () => void;
    onCompleted?: () => void;
  }) => {
    const { Pressable, Text } = require('react-native');
    if (!visible) return null;
    return (
      <Pressable
        testID="mock-webview-modal"
        onPress={() => {
          onCompleted?.();
          onClose();
        }}
      >
        <Text>{`${title ?? ''}:${url ?? ''}`}</Text>
      </Pressable>
    );
  },
}));

jest.mock('./OrderDetailsInsuranceCard.primitives', () => ({
  OptionBActivationCard: ({
    onActivateProtection,
  }: {
    onActivateProtection?: () => void;
  }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable
        testID="mock-option-b-activation-card"
        onPress={onActivateProtection}
      >
        <Text>Activate Remaining Protection</Text>
      </Pressable>
    );
  },
}));

const mockFetchSummary = jest.mocked(fetchOrderAssuranceSummary);
const mockBuildBridgeUrl = jest.mocked(buildSdkClaimBridgeUrl);
const mockResolveItem = jest.mocked(resolveOrderActivatableItem);

function makeActivatableItem(
  overrides: Partial<ActivatableAssuranceItem> = {}
): ActivatableAssuranceItem {
  return {
    orderId: 'order-1',
    orderNumber: 'ORD-1',
    orderItemId: 'item-1',
    productId: 'prod-1',
    name: 'iPhone 16 Pro',
    price: 1500000,
    assuranceFee: 75000,
    deviceType: 'Phone',
    deviceMake: 'Apple',
    deviceModel: 'iPhone 16 Pro',
    deviceColor: 'Black',
    imei: '356938099887766',
    serialNumber: '356938099887766',
    imageUrl: null,
    deliveredAt: '2026-12-01T10:00:00Z',
    mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
    ...overrides,
  };
}

describe('OrderDetailsAssuranceModals', () => {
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

  it('prompts activation when an eligible item resolves and alerts when none or error', async () => {
    const order = { id: 'order-1' } as OrderDetails;
    const item = makeActivatableItem();

    mockResolveItem.mockResolvedValueOnce(item);
    const onSelect = jest.fn();
    await promptOrderAssuranceActivation(order, onSelect);
    expect(onSelect).toHaveBeenCalledWith(item);

    mockResolveItem.mockResolvedValueOnce(null);
    await promptOrderAssuranceActivation(order, onSelect);
    expect(Alert.alert).toHaveBeenCalledWith(
      'Ogabassey Assurance',
      'No eligible delivered item is waiting for activation on this order.'
    );

    mockResolveItem.mockRejectedValueOnce(new Error('Activation lookup down'));
    await promptOrderAssuranceActivation(order, onSelect);
    expect(Alert.alert).toHaveBeenCalledWith(
      'Ogabassey Assurance',
      'Activation lookup down'
    );
  });

  it('forwards activation and webview completion callbacks cleanly', () => {
    const onCloseActivation = jest.fn();
    const onCloseWebFlow = jest.fn();
    const onOpenInspectionUrl = jest.fn();
    const onRefresh = jest.fn();
    const activatingItem = makeActivatableItem({
      orderItemId: 'item-2',
      name: 'MacBook Pro 14',
      deviceType: 'Laptop',
      deviceModel: 'MacBook Pro 14',
      price: 2500000,
    });

    render(
      <OrderDetailsAssuranceModals
        activatingItem={activatingItem}
        webFlow={{
          url: 'https://mycover.ai/claim/2',
          title: 'Report Damage / Claim',
        }}
        onCloseActivation={onCloseActivation}
        onCloseWebFlow={onCloseWebFlow}
        onOpenInspectionUrl={onOpenInspectionUrl}
        onRefresh={onRefresh}
      />
    );

    fireEvent.press(screen.getByTestId('mock-activation-modal'));
    expect(onCloseActivation).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onOpenInspectionUrl).toHaveBeenCalledWith(
      'https://inspect.mycover.ai/item-2'
    );

    fireEvent.press(screen.getByTestId('mock-webview-modal'));
    expect(onRefresh).toHaveBeenCalledTimes(2);
    expect(onCloseWebFlow).toHaveBeenCalledTimes(1);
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

  it('renders remaining activation card when multiple assured items exist or latest policy failed', () => {
    const order = {
      id: 'order-multi',
      shipping_status: 'delivered',
      payment_status: 'paid',
      items: [
        { id: 'item-1', has_assurance: true },
        { id: 'item-2', has_assurance: true },
      ],
    } as unknown as OrderDetails;

    render(
      <OrderDetailsAssuranceSection
        colors={{ card: '#fff', text: '#111', textSecondary: '#666' }}
        insurancePolicy={
          { id: 'pol-1', status: 'active' } as OrderDetailsInsurancePolicy
        }
        onContactSupport={jest.fn()}
        onRefresh={jest.fn()}
        order={order}
      />
    );
    expect(screen.getByTestId('mock-option-b-activation-card')).toBeTruthy();
    fireEvent.press(screen.getByTestId('mock-option-b-activation-card'));
    expect(mockResolveItem).toHaveBeenCalledWith(order);

    jest.clearAllMocks();
    const singleFailedOrder = {
      id: 'order-failed',
      shipping_status: 'delivered',
      payment_status: 'paid',
      items: [{ id: 'item-1', has_assurance: true }],
    } as unknown as OrderDetails;
    render(
      <OrderDetailsAssuranceSection
        colors={{ card: '#fff', text: '#111', textSecondary: '#666' }}
        insurancePolicy={
          { id: 'pol-failed', status: 'failed' } as OrderDetailsInsurancePolicy
        }
        onContactSupport={jest.fn()}
        onRefresh={jest.fn()}
        order={singleFailedOrder}
      />
    );
    expect(screen.getByTestId('mock-option-b-activation-card')).toBeTruthy();
  });
});
