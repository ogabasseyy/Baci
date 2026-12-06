import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyCustomerInfo,
  createEmptyNewCustomerDraft,
} from '@/components/orders/new-order.defaults';
import { createNewOrderCustomerActions } from './createNewOrderCustomerActions';
import { fetchCustomerSavedAddresses } from './fetch-customer-saved-addresses';

vi.mock('react-native', () => ({
  StatusBar: () => null,
  Alert: { alert: vi.fn() },
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
  },
}));

vi.mock('./fetch-customer-saved-addresses', () => ({
  fetchCustomerSavedAddresses: vi.fn(),
}));

type CustomerActionsParams = Parameters<
  typeof createNewOrderCustomerActions
>[0];

function makeActions(overrides: Partial<CustomerActionsParams> = {}) {
  return createNewOrderCustomerActions({
    createCustomer: vi.fn(),
    merchantId: 'merchant-1',
    newCustomer: createEmptyNewCustomerDraft(),
    setCustomer: vi.fn(),
    setCustomerSearch: vi.fn(),
    setDuplicateCustomer: vi.fn(),
    setIsCreatingCustomer: vi.fn(),
    setNewCustomer: vi.fn(),
    setSelectedCountryCode: vi.fn(),
    setShowCustomerModal: vi.fn(),
    ...overrides,
  });
}

describe('createNewOrderCustomerActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps the new-customer draft on close (autosave) and clears transient state', () => {
    const setShowCustomerModal = vi.fn();
    const setIsCreatingCustomer = vi.fn();
    const setNewCustomer = vi.fn();
    const setSelectedCountryCode = vi.fn();
    const setDuplicateCustomer = vi.fn();
    const setCustomerSearch = vi.fn();
    const actions = makeActions({
      setCustomerSearch,
      setDuplicateCustomer,
      setIsCreatingCustomer,
      setNewCustomer,
      setSelectedCountryCode,
      setShowCustomerModal,
    });

    actions.handleCloseCustomerModal();

    expect(setShowCustomerModal).toHaveBeenCalledWith(false);
    expect(setIsCreatingCustomer).toHaveBeenCalledWith(false);
    expect(setDuplicateCustomer).toHaveBeenCalledWith(null);
    expect(setCustomerSearch).toHaveBeenCalledWith('');
    // Draft is preserved: the form/country are NOT reset on dismiss.
    expect(setNewCustomer).not.toHaveBeenCalled();
    expect(setSelectedCountryCode).not.toHaveBeenCalled();
  });

  it('requires first name and phone before creating a customer', async () => {
    await makeActions().handleCreateCustomer();

    expect(Alert.alert).toHaveBeenCalledWith(
      'Required',
      'First Name and Phone are required'
    );
  });

  it('prefers full names and falls back through email, phone, then unknown when selecting a customer', () => {
    const setCustomer = vi.fn();
    const actions = makeActions({ setCustomer });
    const emptyLocality = {
      city: '',
      country: '',
      countryCode: '',
      latitude: undefined,
      longitude: undefined,
      postalCode: '',
      state: '',
    };

    [
      {
        expected: {
          address: '12 Allen Avenue',
          email: 'ada@example.com',
          id: 'customer-1',
          name: 'Ada Lovelace',
          phone: '08012345678',
          ...emptyLocality,
        },
        input: {
          address: '12 Allen Avenue',
          company_name: null,
          customer_type: 'individual' as const,
          email: 'ada@example.com',
          first_name: 'Ada',
          full_name: 'Ada Lovelace',
          id: 'customer-1',
          last_name: 'Lovelace',
          phone: '08012345678',
        },
      },
      {
        expected: {
          address: '',
          email: 'merchant-owner@example.com',
          id: 'customer-2',
          name: 'merchant-owner',
          phone: '',
          ...emptyLocality,
        },
        input: {
          address: null,
          company_name: null,
          customer_type: 'individual' as const,
          email: 'merchant-owner@example.com',
          first_name: null,
          full_name: null,
          id: 'customer-2',
          last_name: null,
          phone: null,
        },
      },
      {
        expected: {
          address: '',
          email: '',
          id: 'customer-3',
          name: '08099999999',
          phone: '08099999999',
          ...emptyLocality,
        },
        input: {
          address: null,
          company_name: null,
          customer_type: 'individual' as const,
          email: null,
          first_name: null,
          full_name: null,
          id: 'customer-3',
          last_name: null,
          phone: '08099999999',
        },
      },
      {
        expected: {
          address: '',
          email: '',
          id: 'customer-4',
          name: 'Unknown',
          phone: '',
          ...emptyLocality,
        },
        input: {
          address: null,
          company_name: null,
          customer_type: 'individual' as const,
          email: null,
          first_name: null,
          full_name: null,
          id: 'customer-4',
          last_name: null,
          phone: null,
        },
      },
    ].forEach(({ expected, input }, index) => {
      actions.handleSelectCustomer(input);
      expect(setCustomer).toHaveBeenNthCalledWith(index + 1, expected);
    });
  });

  const customerWithSavedAddresses = {
    id: 'customer-1',
    address: null,
    city: 'Stale city',
    latitude: 6.6,
    longitude: 3.35,
    company_name: null,
    customer_type: 'individual' as const,
    email: null,
    first_name: 'Ada',
    full_name: 'Ada Merchant',
    last_name: 'Merchant',
    phone: '08030000000',
    saved_addresses: [
      null,
      { is_default: false, address: '1 Other Street' },
      {
        is_default: true,
        address: '12 Example Road',
        phone: '08020000000',
        city: 'Port Harcourt',
        state: 'Rivers',
        country: 'Nigeria',
        postal_code: '500102',
      },
    ],
  };

  it('uses the default saved delivery address when the profile street is blank', () => {
    const setCustomer = vi.fn();
    makeActions({ setCustomer }).handleSelectCustomer(
      customerWithSavedAddresses
    );

    expect(setCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        address: '12 Example Road',
        deliveryPhone: '08020000000',
        phone: '08030000000',
        city: 'Port Harcourt',
        state: 'Rivers',
        country: 'Nigeria',
        postalCode: '500102',
        latitude: undefined,
        longitude: undefined,
      })
    );
  });

  it('keeps a manually entered street when the selected customer lookup returns', async () => {
    vi.mocked(fetchCustomerSavedAddresses).mockResolvedValueOnce(
      customerWithSavedAddresses.saved_addresses
    );
    let customer = createEmptyCustomerInfo();
    const setCustomer = vi.fn<CustomerActionsParams['setCustomer']>(
      (update) => {
        customer = typeof update === 'function' ? update(customer) : update;
      }
    );
    makeActions({ setCustomer }).handleSelectCustomer({
      ...customerWithSavedAddresses,
      saved_addresses: undefined,
    });
    customer = { ...customer, address: '7 Entered Street' };

    await vi.waitFor(() => expect(setCustomer).toHaveBeenCalledTimes(2));
    expect(customer.address).toBe('7 Entered Street');
  });

  it('keeps a complete profile address ahead of the saved-address fallback', () => {
    const setCustomer = vi.fn();
    makeActions({ setCustomer }).handleSelectCustomer({
      ...customerWithSavedAddresses,
      address: '9 Profile Road',
      city: 'Ikeja',
      state: 'Lagos',
    });
    expect(setCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        address: '9 Profile Road',
        city: 'Ikeja',
        state: 'Lagos',
      })
    );
  });

  it('keeps a delivery address entered by staff ahead of the saved address', () => {
    const setCustomer = vi.fn();
    makeActions({
      setCustomer,
      newCustomer: {
        ...createEmptyNewCustomerDraft(),
        address: '7 New Street',
        city: 'Abuja',
        state: 'FCT',
      },
    }).handleSelectCustomer(customerWithSavedAddresses, true);
    expect(setCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        address: '7 New Street',
        city: 'Abuja',
        state: 'FCT',
      })
    );
  });

  it('keeps a different address from using the saved destination phone', () => {
    const setCustomer = vi.fn();
    makeActions({
      setCustomer,
      newCustomer: { ...createEmptyNewCustomerDraft(), address: 'New Road' },
    }).handleSelectCustomer(
      {
        ...customerWithSavedAddresses,
        phone: null,
        saved_addresses: [
          {
            address: 'Saved Road',
            city: 'Ikeja',
            state: 'Lagos',
            phone: '08020000000',
          },
        ],
      },
      true
    );
    expect(setCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ address: 'New Road', phone: '' })
    );
    expect(setCustomer.mock.lastCall?.[0]).not.toHaveProperty('deliveryPhone');
  });

  it.each([
    ['12 Allen Avenue', 'Ikeja', 'Lagos', 6.6, 3.35],
    [' 12 allen avenue, ', 'Ikeja', 'Lagos', 6.6, 3.35],
    ['10 Hospital Road', '', '', undefined, undefined],
  ])('only reuses profile locality when the entered street still matches', (address, city, state, latitude, longitude) => {
    const setCustomer = vi.fn();
    const actions = makeActions({
      newCustomer: { ...createEmptyNewCustomerDraft(), address },
      setCustomer,
    });
    actions.handleSelectCustomer(
      {
        id: 'customer-1',
        address: '12 Allen Avenue',
        city: 'Ikeja',
        state: 'Lagos',
        latitude: 6.6,
        longitude: 3.35,
        company_name: null,
        customer_type: 'individual',
        email: null,
        first_name: 'Ada',
        full_name: 'Ada Merchant',
        last_name: 'Merchant',
        phone: '08030000000',
      },
      true
    );
    expect(setCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        address: address.trim(),
        city,
        state,
        latitude,
        longitude,
      })
    );
  });

  it('bugfix: preserves structured locality when reusing an existing customer', () => {
    const setCustomer = vi.fn();
    const actions = makeActions({ setCustomer });

    actions.handleSelectCustomer({
      address: '12 Allen Avenue',
      city: 'Ikeja',
      company_name: null,
      country: 'Nigeria',
      country_code: 'NG',
      customer_type: 'individual',
      email: 'ada@example.com',
      first_name: 'Ada',
      full_name: 'Ada Lovelace',
      id: 'customer-locality',
      last_name: 'Lovelace',
      latitude: 6.6018,
      longitude: 3.3515,
      phone: '08012345678',
      state: 'Lagos',
      zip_code: '100001',
    });

    expect(setCustomer).toHaveBeenCalledWith({
      address: '12 Allen Avenue',
      city: 'Ikeja',
      country: 'Nigeria',
      countryCode: 'NG',
      email: 'ada@example.com',
      id: 'customer-locality',
      latitude: 6.6018,
      longitude: 3.3515,
      name: 'Ada Lovelace',
      phone: '08012345678',
      postalCode: '100001',
      state: 'Lagos',
    });
  });

  it('reuses the profile pin when locality differs only by comma spacing', () => {
    const setCustomer = vi.fn();
    const actions = makeActions({
      newCustomer: {
        ...createEmptyNewCustomerDraft(),
        address: ' 12 allen avenue, ',
        city: 'Ikeja',
        state: ' Lagos ',
      },
      setCustomer,
    });

    actions.handleSelectCustomer(
      {
        address: '12 Allen Avenue',
        city: 'Ikeja',
        state: 'Lagos',
        latitude: 6.6,
        longitude: 3.35,
        company_name: null,
        customer_type: 'individual',
        email: null,
        first_name: 'Ada',
        full_name: 'Ada Merchant',
        id: 'customer-1',
        last_name: 'Merchant',
        phone: '08030000000',
      },
      true
    );

    expect(setCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        city: 'Ikeja',
        state: 'Lagos',
        latitude: 6.6,
        longitude: 3.35,
      })
    );
  });

  it('reuses the matching profile locality when its country code is blank', () => {
    const setCustomer = vi.fn();
    const actions = makeActions({
      newCustomer: {
        ...createEmptyNewCustomerDraft(),
        address: '12 Allen Avenue',
        city: 'Ikeja',
        state: 'Lagos',
        countryCode: 'NG',
      },
      setCustomer,
    });

    actions.handleSelectCustomer(
      {
        address: '12 Allen Avenue',
        city: 'Ikeja',
        state: 'Lagos',
        country_code: null,
        latitude: 6.6,
        longitude: 3.35,
        company_name: null,
        customer_type: 'individual',
        email: null,
        first_name: 'Ada',
        full_name: 'Ada Lovelace',
        id: 'customer-no-country-code',
        last_name: 'Lovelace',
        phone: '08012345678',
        zip_code: null,
      },
      true
    );

    expect(setCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        address: '12 Allen Avenue',
        city: 'Ikeja',
        state: 'Lagos',
        latitude: 6.6,
        longitude: 3.35,
      })
    );
  });
});
