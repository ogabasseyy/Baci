// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Domain } from '@/components/domains/domain-types';

const mockAlert = vi.fn();
const mockRpc = vi.fn();
const mockGetSession = vi.fn();
const mockUseMerchant = vi.fn();

vi.mock('react-native', () => ({
  Alert: {
    alert: (...args: unknown[]) => mockAlert(...args),
  },
  Linking: {
    canOpenURL: vi.fn(),
    openURL: vi.fn(),
  },
}));

vi.mock('@/hooks/useMerchant', () => ({
  useMerchant: () => mockUseMerchant(),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockGetSession(),
    },
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

import { useDomainActions } from './useDomainActions';

const ACTIVE_DOMAIN: Domain = {
  id: 'dom-1',
  domain: 'Shop.Example.com',
  tld: '.com',
  domain_type: 'custom',
  status: 'active',
  is_primary: false,
  ssl_status: 'active',
  verified_at: '2026-11-28T12:00:00Z',
  created_at: '2026-11-28T12:00:00Z',
};

describe('useDomainActions', () => {
  const onRefresh = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseMerchant.mockReturnValue({ merchant: { id: 'merchant-1' } });
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: 'tok-1' } },
    });
  });

  it('calls set_merchant_primary_domain RPC with normalized merchant and hostname', async () => {
    mockRpc.mockResolvedValue({ error: null });
    const { result } = renderHook(() => useDomainActions({ onRefresh }));

    act(() => {
      result.current.handleOptionAction('set_primary', ACTIVE_DOMAIN);
    });

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith('set_merchant_primary_domain', {
        p_merchant_id: 'merchant-1',
        p_domain: 'shop.example.com',
      });
      expect(mockAlert).toHaveBeenCalledWith(
        'Success',
        'Shop.Example.com is now your primary domain.'
      );
      expect(onRefresh).toHaveBeenCalledTimes(1);
    });
  });

  it('surfaces an error alert and skips refresh when set_merchant_primary_domain rejects', async () => {
    mockRpc.mockResolvedValue({
      error: { message: 'domain_deletion_in_progress' },
    });
    const { result } = renderHook(() => useDomainActions({ onRefresh }));

    act(() => {
      result.current.handleOptionAction('set_primary', ACTIVE_DOMAIN);
    });

    await waitFor(() => {
      expect(mockAlert).toHaveBeenCalledWith(
        'Error',
        'Failed to set primary domain. Please try again.'
      );
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('shows Deletion In Progress alert for 202 asynchronous deletion responses', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          released: false,
          lifecycleState: 'deleting_reconciling',
        }),
        { status: 202, headers: { 'content-type': 'application/json' } }
      )
    );

    const { result } = renderHook(() => useDomainActions({ onRefresh }));
    act(() => {
      result.current.handleOptionAction('delete', ACTIVE_DOMAIN);
    });

    // Trigger destructive confirmation button from Alert.alert
    const confirmButtons = mockAlert.mock.calls[0]?.[2] as Array<{
      text: string;
      onPress?: () => Promise<void>;
    }>;
    const deleteBtn = confirmButtons.find((btn) => btn.text === 'Delete');
    expect(deleteBtn?.onPress).toBeDefined();

    await act(async () => {
      await deleteBtn?.onPress?.();
    });

    expect(mockAlert).toHaveBeenCalledWith(
      'Deletion In Progress',
      'Provider cleanup is finishing in the background. This domain will disappear once removal completes.'
    );
    expect(onRefresh).toHaveBeenCalledTimes(1);
    fetchSpy.mockRestore();
  });

  it('includes required DNS verificationRecords in the alert when verification fails', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: false,
          error: 'Cloudflare hostname or SSL certificate is still pending.',
          verificationRecords: [
            {
              type: 'TXT',
              name: '_acme-challenge.shop.example.com',
              value: 'dcv-token-123',
            },
          ],
        }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      )
    );

    const { result } = renderHook(() => useDomainActions({ onRefresh }));
    act(() => {
      result.current.handleOptionAction('verify', {
        ...ACTIVE_DOMAIN,
        status: 'pending',
      });
    });

    await waitFor(() => {
      expect(mockAlert).toHaveBeenCalledWith(
        'Verification Failed',
        expect.stringContaining(
          'TXT _acme-challenge.shop.example.com -> dcv-token-123'
        )
      );
    });
    fetchSpy.mockRestore();
  });
});
