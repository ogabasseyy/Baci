import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { AssuranceLifecycleRow } from '@/services/assurance-lifecycle-types';
import { AssuranceLifecycleTable } from './assurance-lifecycle-table';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

const sampleRow: AssuranceLifecycleRow = {
  rowKey: 'item:item-1',
  policyId: null,
  orderId: 'ord-1',
  orderItemId: 'item-1',
  orderNumber: 'ORD-404',
  customerId: 'cust-1',
  customerName: 'Amaka Obi',
  customerEmail: 'amaka@example.com',
  customerPhone: '08012345678',
  deviceLabel: 'iPhone 16 Pro Max',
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
  deliveredAt: '2026-12-01T00:00:00Z',
  daysSinceDelivery: 15,
  daysSincePolicyCreated: null,
  failureReason: null,
  source: 'order_item',
  stage: 'needs_activation',
  edgeFlags: ['stale_unactivated_14d'],
  reminders: [
    {
      id: 'ev-1',
      eventType: 'activation_reminder_d2',
      channel: 'email',
      status: 'sent',
      createdAt: '2026-12-03T08:00:00Z',
    },
  ],
};

describe('AssuranceLifecycleTable', () => {
  it('renders empty state cleanly', () => {
    render(
      <AssuranceLifecycleTable
        rows={[]}
        sendingKey={null}
        onSendReminder={vi.fn()}
      />
    );
    expect(
      screen.getByText(
        'No Ogabassey Assurance records match the selected filter.'
      )
    ).toBeTruthy();
  });

  it('renders customer row details, micro-events, edge warnings, and actions', () => {
    const onSend = vi.fn();
    render(
      <AssuranceLifecycleTable
        rows={[sampleRow]}
        sendingKey={null}
        onSendReminder={onSend}
      />
    );

    expect(screen.getByText('Amaka Obi')).toBeTruthy();
    expect(screen.getByText('iPhone 16 Pro Max')).toBeTruthy();
    expect(screen.getByText('14+ Days Delivered Unactivated')).toBeTruthy();
    expect(screen.getByText('activation reminder d2')).toBeTruthy();

    const waLink = screen.getByLabelText('WhatsApp Amaka Obi');
    expect(waLink.getAttribute('href')).toBe('https://wa.me/2348012345678');

    fireEvent.click(screen.getByRole('button', { name: /Send Reminder/i }));
    expect(onSend).toHaveBeenCalledWith(sampleRow);
  });
});
