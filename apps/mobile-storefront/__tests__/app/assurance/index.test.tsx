import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Linking } from 'react-native';
import type { CustomerAssurancePolicy } from '@/components/assurance/assurance-api';

const mockFetchCustomerAssurancePolicies =
  jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockWebViewProps = jest.fn();

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
}));

jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

jest.mock('@/components/assurance/AssuranceActivationModal', () => ({
  AssuranceActivationModal: () => null,
}));

jest.mock('@/components/assurance/AssuranceFlowWebViewModal', () => ({
  AssuranceFlowWebViewModal: (props: {
    visible: boolean;
    url: string | null;
    title: string;
  }) => {
    mockWebViewProps(props);
    return null;
  },
}));

jest.mock('@/components/assurance/assurance-api', () => ({
  fetchCustomerAssurancePolicies: (...args: unknown[]) =>
    mockFetchCustomerAssurancePolicies(...args),
  buildSdkClaimBridgeUrl: (token?: string | null) =>
    token
      ? `https://usebaci.com/insurance/sdk-claim?token=${encodeURIComponent(token)}`
      : null,
}));

import AssuranceHubScreen from '@/app/assurance/index';

const basePolicy: CustomerAssurancePolicy = {
  id: 'pol-1',
  orderId: 'ord-1',
  orderNumber: 'OG-100',
  orderItemId: 'item-1',
  policyNumber: 'MCA-POL-100',
  mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  status: 'active',
  source: 'customer_activation',
  startDate: '2026-12-01T00:00:00.000Z',
  expiryDate: '2027-12-01T00:00:00.000Z',
  premium: 25_000,
  coverage: 500_000,
  itemsInsured: { product_name: 'iPhone 16 Pro' },
  claimStatus: 'none',
  claimStage: null,
  claimProgress: null,
  claimComment: null,
  certificateUrl: null,
  provider: 'Sovereign Trust Insurance Plc',
  policyType: 'gadget',
  inspectionLink: null,
  inspectionStatus: 'completed',
  claimLink: null,
  activationFailureReason: null,
  orderDelivered: true,
  sdkClaimToken: 'v2.stale-mount-token',
};

describe('AssuranceHubScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('fetches a fresh sdkClaimToken on press instead of opening the stale mount-time token', async () => {
    mockFetchCustomerAssurancePolicies
      .mockResolvedValueOnce({
        policies: [basePolicy],
        activatableItems: [],
      })
      .mockResolvedValueOnce({
        policies: [
          {
            ...basePolicy,
            sdkClaimToken: 'v2.fresh-press-token',
          },
        ],
        activatableItems: [],
      });

    render(<AssuranceHubScreen />);

    await waitFor(() => {
      expect(screen.getByText('Report Damage / File a Claim')).toBeTruthy();
    });

    fireEvent.press(screen.getByText('Report Damage / File a Claim'));

    await waitFor(() => {
      expect(mockFetchCustomerAssurancePolicies).toHaveBeenCalledTimes(2);
      expect(mockWebViewProps).toHaveBeenLastCalledWith(
        expect.objectContaining({
          visible: true,
          url: 'https://usebaci.com/insurance/sdk-claim?token=v2.fresh-press-token',
        })
      );
    });
  });

  it('surfaces an unavailable message when refreshed policy returns no claim token or link', async () => {
    mockFetchCustomerAssurancePolicies
      .mockResolvedValueOnce({
        policies: [basePolicy],
        activatableItems: [],
      })
      .mockResolvedValueOnce({
        policies: [
          {
            ...basePolicy,
            sdkClaimToken: null,
          },
        ],
        activatableItems: [],
      });

    render(<AssuranceHubScreen />);

    await waitFor(() => {
      expect(screen.getByText('Report Damage / File a Claim')).toBeTruthy();
    });

    fireEvent.press(screen.getByText('Report Damage / File a Claim'));

    await waitFor(() => {
      expect(
        screen.getByText(
          'Claim window is temporarily unavailable. Please pull to refresh.'
        )
      ).toBeTruthy();
    });
    expect(mockWebViewProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        visible: false,
        url: null,
      })
    );
  });

  it('opens PDF certificates externally via Linking.openURL instead of the in-app WebView', async () => {
    const openUrlSpy = jest
      .spyOn(Linking, 'openURL')
      .mockResolvedValue(true as never);
    mockFetchCustomerAssurancePolicies.mockResolvedValueOnce({
      policies: [
        {
          ...basePolicy,
          certificateUrl:
            'https://s3.eu-west-2.amazonaws.com/staging.mycover.ai/cert.pdf',
        },
      ],
      activatableItems: [],
    });

    render(<AssuranceHubScreen />);

    await waitFor(() => {
      expect(screen.getByText('Certificate')).toBeTruthy();
    });

    fireEvent.press(screen.getByText('Certificate'));

    await waitFor(() => {
      expect(openUrlSpy).toHaveBeenCalledWith(
        'https://s3.eu-west-2.amazonaws.com/staging.mycover.ai/cert.pdf'
      );
    });
    expect(mockWebViewProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        visible: false,
        url: null,
      })
    );
    openUrlSpy.mockRestore();
  });
});
