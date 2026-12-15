import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import {
  activateCustomerAssurance,
  buildSdkClaimBridgeUrl,
  fetchCustomerAssurancePolicies,
  fetchOrderAssuranceSummary,
  reconcileCustomerAssurancePolicy,
} from './assurance-api';

const mockGetSession =
  jest.fn<
    () => Promise<{ data: { session: { access_token: string } | null } }>
  >();

jest.mock('@/env', () => ({
  EXPO_PUBLIC_API_URL: 'https://usebaci.com',
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockGetSession(),
    },
  },
}));

describe('assurance-api', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: 'tok-123' } },
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('requires an authenticated session before fetching customer policies', async () => {
    mockGetSession.mockResolvedValueOnce({ data: { session: null } });

    await expect(fetchCustomerAssurancePolicies()).rejects.toThrow(/sign in/i);
  });

  it('fetches customer assurance policies and order summaries with bearer auth', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        found: true,
        policies: [{ id: 'pol-1' }],
        activatableItems: [],
        mycoverPublicKey: 'pk_test_1',
        isTestMode: false,
      }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const policiesRes = await fetchCustomerAssurancePolicies();
    expect(policiesRes.policies).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://usebaci.com/api/insurance/policies',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer tok-123' },
      })
    );

    const summaryRes = await fetchOrderAssuranceSummary('ord-99');
    expect(summaryRes.found).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://usebaci.com/api/insurance/policy/ord-99',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer tok-123' },
      })
    );
  });

  it('submits JSON payload when no photoUri is provided', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        policyId: 'pol-1',
        status: 'active',
        policyNumber: 'MC-100',
        inspectionLink: 'https://mycover.ai/purchase?q=inspect',
        claimLink: null,
        alreadyExisted: false,
      }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await activateCustomerAssurance({
      orderId: 'ord-1',
      orderItemId: 'item-1',
      gender: 'Male',
      dateOfBirth: '1994-03-11',
      imei: '356938035643809',
      deviceType: 'Phone',
    });

    expect(result.policyNumber).toBe('MC-100');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://usebaci.com/api/insurance/activate',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-123',
          'Content-Type': 'application/json',
        },
        body: expect.stringContaining('356938035643809'),
      })
    );
  });

  it('submits FormData when photoUri is provided and propagates server error messages', async () => {
    const appendSpy = jest
      .spyOn(FormData.prototype, 'append')
      .mockImplementation(() => {});
    const fetchMock = jest
      .fn<
        (
          _input: string,
          _init?: RequestInit
        ) => Promise<{ ok: boolean; json: () => Promise<unknown> }>
      >()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          policyId: 'pol-2',
          status: 'active',
          policyNumber: 'MC-200',
          inspectionLink: null,
          claimLink: null,
          alreadyExisted: false,
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: 'Date of birth is required' }),
      });
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await activateCustomerAssurance({
      orderId: 'ord-1',
      orderItemId: 'item-1',
      gender: 'Female',
      dateOfBirth: '1996-08-22',
      serialNumber: 'C02SERIAL123',
      deviceType: 'Laptop',
      photoUri: 'file:///device.jpg',
    });

    expect(result.policyId).toBe('pol-2');
    const firstInit = fetchMock.mock.calls[0]?.[1];
    expect(firstInit?.body).toBeInstanceOf(FormData);
    expect(appendSpy).toHaveBeenCalledWith('orderId', 'ord-1');
    expect(appendSpy).toHaveBeenCalledWith('devicePhoto', {
      uri: 'file:///device.jpg',
      name: 'device-photo.jpg',
      type: 'image/jpeg',
    });

    await expect(
      activateCustomerAssurance({
        orderId: 'ord-1',
        orderItemId: 'item-1',
        gender: 'Female',
        dateOfBirth: '1996-08-22',
      })
    ).rejects.toThrow('Date of birth is required');
  });

  it('builds the SDK claim bridge URL from a signed token and rejects empty tokens', () => {
    expect(buildSdkClaimBridgeUrl('signed-token-123')).toBe(
      'https://usebaci.com/insurance/sdk-claim?token=signed-token-123'
    );
    expect(buildSdkClaimBridgeUrl('   ')).toBeNull();
    expect(buildSdkClaimBridgeUrl(null)).toBeNull();
  });

  it('posts policyId to /api/insurance/reconcile when reconciling processing activations', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        policyId: 'pol-proc-1',
        status: 'active',
        policyNumber: 'MC-900',
        inspectionLink: null,
        claimLink: null,
        alreadyExisted: true,
      }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await reconcileCustomerAssurancePolicy('pol-proc-1');

    expect(result).toMatchObject({
      policyId: 'pol-proc-1',
      status: 'active',
      policyNumber: 'MC-900',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://usebaci.com/api/insurance/reconcile',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer tok-123',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ policyId: 'pol-proc-1' }),
      })
    );
  });
});
