import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AssuranceLifecycleClient } from './assurance-lifecycle-client';

const mockFetchWithCsrf = vi.fn();

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => mockFetchWithCsrf(...args),
}));

describe('AssuranceLifecycleClient', () => {
  const snapshotPayload = {
    success: true,
    isTestMode: false,
    kpis: {
      needsActivation: 1,
      pendingInspection: 1,
      activeClaims: 0,
      expiringSoon: 0,
      activePolicies: 1,
      inTransit: 0,
      needsAttention: 0,
    },
    rows: [
      {
        rowKey: 'item:item-1',
        policyId: null,
        orderId: 'ord-1',
        orderItemId: 'item-1',
        orderNumber: 'ORD-101',
        customerId: 'cust-1',
        customerName: 'Tolu Ade',
        customerEmail: 'tolu@example.com',
        customerPhone: '08011112222',
        deviceLabel: 'iPhone 15',
        policyNumber: null,
        policyStatus: null,
        inspectionStatus: null,
        inspectionLink: null,
        claimStatus: null,
        claimStage: null,
        claimLink: null,
        certificateUrl: null,
        policyExpiryDate: null,
        daysRemaining: null,
        orderDelivered: true,
        deliveredAt: '2026-12-10T00:00:00Z',
        daysSinceDelivery: 6,
        daysSincePolicyCreated: null,
        failureReason: null,
        source: 'order_item',
        stage: 'needs_activation',
        edgeFlags: [],
        reminders: [],
      },
      {
        rowKey: 'pol:pol-active',
        policyId: 'pol-active',
        orderId: 'ord-2',
        orderItemId: 'item-2',
        orderNumber: 'ORD-102',
        customerId: 'cust-active',
        customerName: 'Amaka Active',
        customerEmail: 'amaka@example.com',
        customerPhone: '08022223333',
        deviceLabel: 'Galaxy S24',
        policyNumber: 'MCA-202',
        policyStatus: 'active',
        inspectionStatus: 'pending',
        inspectionLink: 'https://inspect.mycover.ai/202',
        claimStatus: null,
        claimStage: null,
        claimLink: null,
        certificateUrl: null,
        policyExpiryDate: '2027-06-01T00:00:00Z',
        daysRemaining: null,
        orderDelivered: true,
        deliveredAt: '2026-12-10T00:00:00Z',
        daysSinceDelivery: 6,
        daysSincePolicyCreated: 5,
        failureReason: null,
        source: 'merchant_confirm',
        stage: 'pending_inspection',
        edgeFlags: [],
        reminders: [],
      },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(snapshotPayload),
    } as Response);
    mockFetchWithCsrf.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ sent: true, channel: 'email' }),
    });
  });

  it('loads and renders lifecycle snapshot rows and triggers manual reminders', async () => {
    render(<AssuranceLifecycleClient />);

    await waitFor(() => {
      expect(screen.getByText('Tolu Ade')).toBeTruthy();
    });

    fireEvent.click(
      screen.getAllByRole('button', { name: /Send Reminder/i })[0]
    );

    await waitFor(() => {
      expect(mockFetchWithCsrf).toHaveBeenCalledWith(
        '/api/dashboard/insurance/reminders',
        expect.objectContaining({
          method: 'POST',
        })
      );
    });
  });

  it('filters Active Policies KPI card by active/claimed policy status across stages', async () => {
    render(<AssuranceLifecycleClient />);

    await waitFor(() => {
      expect(screen.getByText('Tolu Ade')).toBeTruthy();
      expect(screen.getByText('Amaka Active')).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole('button', { name: /^Active Policies\b/i })
    );

    expect(screen.getByText('Amaka Active')).toBeTruthy();
    expect(screen.queryByText('Tolu Ade')).toBeNull();
  });
});
