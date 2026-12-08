import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ReactNode } from 'react';
import type { ActivatableAssuranceItem } from './assurance-api';

const mockLaunchImageLibraryAsync =
  jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockActivateCustomerAssurance =
  jest.fn<(...args: unknown[]) => Promise<unknown>>();

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: (...args: unknown[]) =>
    mockLaunchImageLibraryAsync(...args),
}));

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('./assurance-api', () => ({
  activateCustomerAssurance: (...args: unknown[]) =>
    mockActivateCustomerAssurance(...args),
}));

import { AssuranceActivationModal } from './AssuranceActivationModal';

const phoneItem: ActivatableAssuranceItem = {
  orderId: 'order-1',
  orderNumber: 'OG-1001',
  orderItemId: 'item-1',
  productId: 'prod-1',
  name: 'iPhone 16 Pro',
  price: 1_500_000,
  assuranceFee: 75_000,
  deviceType: 'Phone',
  deviceMake: 'Apple',
  deviceModel: 'iPhone 16 Pro',
  deviceColor: 'Black',
  imei: '356938035643809',
  serialNumber: null,
  imageUrl: 'https://cdn.ogabassey.com/iphone.jpg',
  deliveredAt: '2026-12-01T10:00:00Z',
  mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
};

const laptopItem: ActivatableAssuranceItem = {
  ...phoneItem,
  orderItemId: 'item-2',
  name: 'MacBook Air M3',
  deviceType: 'Laptop',
  imei: null,
  serialNumber: null,
};

describe('AssuranceActivationModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLaunchImageLibraryAsync.mockResolvedValue({
      canceled: false,
      assets: [
        {
          uri: 'file:///tmp/phone.jpg',
          fileName: 'phone.jpg',
          mimeType: 'image/jpeg',
        },
      ],
    });
  });

  it('validates YYYY-MM-DD date of birth and minimum 10-character laptop serial', () => {
    render(
      <AssuranceActivationModal
        item={laptopItem}
        visible
        onClose={jest.fn()}
        onActivated={jest.fn()}
      />
    );

    fireEvent.press(screen.getAllByText('Activate Protection')[1]);
    expect(
      screen.getByText(
        'Enter Date of Birth in YYYY-MM-DD format (e.g. 1995-05-10).'
      )
    ).toBeTruthy();

    fireEvent.changeText(
      screen.getByPlaceholderText('1995-05-10'),
      '1995-05-10'
    );
    fireEvent.changeText(screen.getByPlaceholderText('C02YM1234567'), 'SHORT');
    fireEvent.press(screen.getAllByText('Activate Protection')[1]);

    expect(
      screen.getByText('Laptop serial number must be at least 10 characters.')
    ).toBeTruthy();
    expect(mockActivateCustomerAssurance).not.toHaveBeenCalled();
  });

  it('picks device photo, submits activation payload, and invokes callbacks', async () => {
    const onClose = jest.fn();
    const onActivated = jest.fn();
    mockActivateCustomerAssurance.mockResolvedValueOnce({
      policyId: 'pol-1',
      status: 'active',
      policyNumber: 'MCA-001',
      inspectionLink: 'https://inspect.mycover.ai/1',
      claimLink: null,
      alreadyExisted: false,
    });

    render(
      <AssuranceActivationModal
        item={phoneItem}
        visible
        onClose={onClose}
        onActivated={onActivated}
      />
    );

    fireEvent.changeText(
      screen.getByPlaceholderText('1995-05-10'),
      '1995-05-10'
    );
    fireEvent.press(screen.getByText('Upload Device Photo (required)'));

    await waitFor(() => {
      expect(screen.getByText('Selected: phone.jpg')).toBeTruthy();
    });

    fireEvent.press(screen.getAllByText('Activate Protection')[1]);

    await waitFor(() => {
      expect(mockActivateCustomerAssurance).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: 'order-1',
          orderItemId: 'item-1',
          dateOfBirth: '1995-05-10',
          imei: '356938035643809',
          photoUri: 'file:///tmp/phone.jpg',
          photoName: 'phone.jpg',
        })
      );
    });

    expect(onActivated).toHaveBeenCalledWith('https://inspect.mycover.ai/1');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('displays API activation errors without closing modal', async () => {
    const onClose = jest.fn();
    mockActivateCustomerAssurance.mockRejectedValueOnce(
      new Error('Provider rejected duplicate IMEI')
    );

    render(
      <AssuranceActivationModal
        item={phoneItem}
        visible
        onClose={onClose}
        onActivated={jest.fn()}
      />
    );

    fireEvent.changeText(
      screen.getByPlaceholderText('1995-05-10'),
      '1995-05-10'
    );
    fireEvent.press(screen.getByText('Upload Device Photo (required)'));

    await waitFor(() => {
      expect(screen.getByText('Selected: phone.jpg')).toBeTruthy();
    });

    fireEvent.press(screen.getAllByText('Activate Protection')[1]);

    await waitFor(() => {
      expect(screen.getByText('Provider rejected duplicate IMEI')).toBeTruthy();
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('requires a device photo upload before calling activateCustomerAssurance', () => {
    render(
      <AssuranceActivationModal
        item={phoneItem}
        visible
        onClose={jest.fn()}
        onActivated={jest.fn()}
      />
    );

    fireEvent.changeText(
      screen.getByPlaceholderText('1995-05-10'),
      '1995-05-10'
    );
    fireEvent.press(screen.getAllByText('Activate Protection')[1]);

    expect(
      screen.getByText(
        'Please upload a clear photo of your device to activate protection.'
      )
    ).toBeTruthy();
    expect(mockActivateCustomerAssurance).not.toHaveBeenCalled();
  });
});
