import '../../test/mocks/negotiations-test-setup';

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Alert } from 'react-native';
import { describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api-client';
import { mocks } from '../../test/mocks/negotiations-test-setup';
import NegotiationsScreen from './negotiations';

describe('NegotiationsScreen', () => {
  it('executes the production query with its merchant scope and explicit columns', async () => {
    render(<NegotiationsScreen />);
    await screen.findByText('Wireless Headphones');
    expect(mocks.queryOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ['negotiation_requests', 'merchant-1'],
        enabled: true,
        queryFn: expect.any(Function),
      })
    );
    expect(mocks.queryCalls).toContainEqual({
      method: 'select',
      args: [
        'id, customer_id, type, status, offered_price, item_info, cart_snapshot, customer_email, customer_phone, counter_offer, created_at, evidence_url',
      ],
    });
    expect(mocks.queryCalls).toContainEqual({
      method: 'eq',
      args: ['merchant_id', 'merchant-1'],
    });
  });

  it('resolves negotiation status through the server endpoint', async () => {
    render(<NegotiationsScreen />);

    fireEvent.click(await screen.findByText('Accept Offer'));

    await waitFor(() => {
      expect(apiClient).toHaveBeenCalledWith('/api/negotiations/resolve', {
        method: 'POST',
        body: JSON.stringify({
          negotiationId: 'negotiation-1',
          status: 'accepted',
        }),
      });
    });
    expect(mocks.queryCalls.some(({ method }) => method === 'update')).toBe(
      false
    );
  });

  it('sends rejected decisions to the same server endpoint', async () => {
    render(<NegotiationsScreen />);

    fireEvent.click(await screen.findByText('Reject'));

    await waitFor(() => {
      expect(apiClient).toHaveBeenCalledWith('/api/negotiations/resolve', {
        method: 'POST',
        body: JSON.stringify({
          negotiationId: 'negotiation-1',
          status: 'rejected',
        }),
      });
    });
  });

  it('sends the entered counter offer to the server', async () => {
    vi.mocked(apiClient).mockResolvedValueOnce({
      notified: true,
      status: 'countered',
    });
    render(<NegotiationsScreen />);

    fireEvent.click(await screen.findByText('Counter Offer'));
    fireEvent.change(
      screen.getByRole('textbox', { name: /counter offer amount/i }),
      {
        target: { value: '9,250.50' },
      }
    );
    fireEvent.click(screen.getByText('Send Counter Offer'));

    await waitFor(() => {
      expect(apiClient).toHaveBeenCalledWith('/api/negotiations/resolve', {
        method: 'POST',
        body: JSON.stringify({
          negotiationId: 'negotiation-1',
          status: 'countered',
          counterOffer: 9250.5,
        }),
      });
      expect(Alert.alert).toHaveBeenCalledWith(
        'Customer notified',
        'The counter offer notification was sent.'
      );
    });
  });

  it('surfaces resolve failures instead of treating notification failure as success', async () => {
    vi.mocked(apiClient).mockRejectedValueOnce(
      new Error('Failed to notify the customer. Please try again.')
    );

    render(<NegotiationsScreen />);

    fireEvent.click(await screen.findByText('Accept Offer'));

    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledWith(
        'Error',
        'Failed to notify the customer. Please try again.'
      );
    });
    expect(mocks.notificationAsync).toHaveBeenCalledWith('error');
    expect(mocks.notificationAsync).not.toHaveBeenCalledWith('success');
  });

  it('subscribes to all merchant negotiation row changes', async () => {
    render(<NegotiationsScreen />);

    await waitFor(() => {
      expect(mocks.channelOn).toHaveBeenCalledWith(
        'postgres_changes',
        expect.objectContaining({
          event: '*',
          filter: 'merchant_id=eq.merchant-1',
          schema: 'public',
          table: 'negotiation_requests',
        }),
        expect.any(Function)
      );
    });
  });

  it('does not fetch or render negotiations when the merchant context is missing', async () => {
    mocks.merchant = null;

    render(<NegotiationsScreen />);

    await waitFor(() => {
      expect(screen.queryByText('Accept Offer')).toBeNull();
    });
    expect(mocks.queryCalls.some(({ method }) => method === 'select')).toBe(
      false
    );
    expect(mocks.queryCalls.some(({ method }) => method === 'update')).toBe(
      false
    );
  });

  it('shows an error when the resolve API fails', async () => {
    vi.mocked(apiClient).mockRejectedValueOnce(new Error('permission denied'));

    render(<NegotiationsScreen />);

    fireEvent.click(await screen.findByText('Accept Offer'));

    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledWith('Error', 'permission denied');
    });
    expect(mocks.notificationAsync).toHaveBeenCalledWith('error');
  });

  it('shows a stale-state error and refreshes when the request was already handled', async () => {
    vi.mocked(apiClient).mockRejectedValueOnce(
      new Error('This request was already handled. Pull to refresh.')
    );

    render(<NegotiationsScreen />);

    const acceptButton = await screen.findByText('Accept Offer');
    mocks.invalidateQueries.mockClear();
    mocks.selectResult = { data: [], error: null };

    fireEvent.click(acceptButton);

    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledWith(
        'Error',
        'This request was already handled. Pull to refresh.'
      );
    });
    // Must NOT report success or notify the customer for a no-op update.
    expect(mocks.notificationAsync).toHaveBeenCalledWith('error');
    expect(mocks.notificationAsync).not.toHaveBeenCalledWith('success');
    await waitFor(() => {
      expect(mocks.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ['negotiation_requests', 'merchant-1'],
      });
      expect(screen.queryByText('Wireless Headphones')).not.toBeInTheDocument();
    });
  });
});
