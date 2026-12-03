import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { OrderAuditEvent } from '@/hooks/orders/useOrderAuditEvents';
import { OrderAuditTrailCard } from './OrderAuditTrailCard';

vi.mock('@react-native-vector-icons/ionicons', () => ({
  default: () => null,
}));

vi.mock('react-native', async () => {
  const React = await import('react');

  return {
    Pressable: ({
      accessibilityLabel,
      accessibilityState,
      accessibilityValue,
      children,
      onPress,
    }: {
      accessibilityLabel: string;
      accessibilityState: { expanded: boolean };
      accessibilityValue: { text: string };
      children?: ReactNode;
      onPress: () => void;
    }) =>
      React.createElement(
        'button',
        {
          'aria-label': accessibilityLabel,
          'aria-expanded': accessibilityState.expanded,
          'aria-description': accessibilityValue.text,
          onClick: onPress,
        },
        children
      ),
    StyleSheet: {
      create: (styles: Record<string, unknown>) => styles,
    },
    Text: ({ children }: { children?: ReactNode }) =>
      React.createElement('span', null, children),
    View: ({ children }: { children?: ReactNode }) =>
      React.createElement('div', null, children),
  };
});

const colors = {
  border: '#e2e8f0',
  card: '#ffffff',
  text: '#0f172a',
  success: '#16a34a',
  error: '#dc2626',
  textMuted: '#94a3b8',
  textSecondary: '#64748b',
};

function auditEvent(overrides: Partial<OrderAuditEvent>): OrderAuditEvent {
  return {
    actor_user_id: 'user-1',
    change_category: 'financial',
    changed_fields: ['items', 'total'],
    created_at: '2026-06-26T12:00:00.000Z',
    id: 'audit-1',
    ...overrides,
  };
}

describe('OrderAuditTrailCard', () => {
  const price = (amount: number) => `₦${amount.toLocaleString('en-NG')}`;

  it('renders latest audit events with readable field labels', () => {
    render(
      <OrderAuditTrailCard
        colors={colors}
        events={[auditEvent({})]}
        formatDate={() => 'Jun 26, 2026'}
        formatPrice={price}
        isError={false}
        isLoading={false}
      />
    );

    expect(screen.getByText('Audit trail')).toBeInTheDocument();
    expect(screen.getByText('Financial')).toBeInTheDocument();
    expect(screen.getByText('Items, Total')).toBeInTheDocument();
    expect(screen.getByText('Jun 26, 2026')).toBeInTheDocument();
  });

  it('shows a recorded cash top-up even without generic order edits', () => {
    const timestamp = '2026-12-03T12:04:00Z';
    render(
      <OrderAuditTrailCard
        colors={colors}
        events={[]}
        amendmentPayments={[
          {
            id: 'payment-1',
            method: 'Cash',
            amount: 20000,
            recordedAt: timestamp,
          },
        ]}
        amendmentRefunds={[
          {
            id: 'refund-1',
            amount: 5000,
            recordedAt: '2026-12-03T12:05:00Z',
            provider: 'Paystack',
            reference: '19275788',
          },
        ]}
        formatDate={(date) => date}
        formatPrice={price}
        isError={false}
        isLoading={false}
      />
    );
    expect(screen.getByText('Cash payment recorded')).toBeInTheDocument();
    expect(screen.getByText('+₦20,000')).toBeInTheDocument();
    expect(screen.getByText('Refund completed')).toBeInTheDocument();
    expect(screen.getByText('−₦5,000')).toBeInTheDocument();
    expect(screen.getByText(timestamp)).toBeInTheDocument();

    const refund = screen.getByRole('button', { name: 'Refund completed' });
    expect(refund).toHaveAttribute(
      'aria-description',
      '−₦5,000, 2026-12-03T12:05:00Z'
    );
    expect(refund).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('19275788')).not.toBeInTheDocument();
    fireEvent.click(refund);
    expect(refund).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Paystack')).toBeInTheDocument();
    expect(screen.getByText('Refund reference')).toBeInTheDocument();
    expect(screen.getByText('19275788')).toBeInTheDocument();

    const cash = screen.getByRole('button', { name: 'Cash payment recorded' });
    fireEvent.click(cash);
    expect(refund).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Cash')).toBeInTheDocument();
    expect(screen.queryByText('Refund reference')).not.toBeInTheDocument();
  });

  it('keeps audit events and refund transactions distinct when ids collide', () => {
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    try {
      render(
        <OrderAuditTrailCard
          colors={colors}
          events={[auditEvent({ id: 'shared-id' })]}
          amendmentRefunds={[
            {
              id: 'shared-id',
              amount: 5000,
              recordedAt: '2026-12-03T12:05:00Z',
            },
          ]}
          formatDate={String}
          formatPrice={price}
          isError={false}
          isLoading={false}
        />
      );
      fireEvent.click(screen.getByRole('button', { name: 'Refund completed' }));
      expect(screen.getByText('Financial')).toBeInTheDocument();
      expect(screen.getByText('Completed')).toBeInTheDocument();
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it('shows the merchant-verified refund method', () => {
    render(
      <OrderAuditTrailCard
        colors={colors}
        events={[]}
        amendmentRefunds={[
          {
            id: 'verified-refund',
            amount: 5000,
            method: 'Bank transfer',
            recordedAt: '2026-12-03T12:05:00Z',
          },
        ]}
        formatDate={String}
        formatPrice={price}
        isError={false}
        isLoading={false}
      />
    );
    expect(screen.getByText('Verified refund')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refund completed' }));
    expect(screen.getByText('Refund method')).toBeInTheDocument();
    expect(screen.getByText('Bank transfer')).toBeInTheDocument();
    expect(screen.queryByText('Refund provider')).not.toBeInTheDocument();
  });

  it('orders adjustment and audit rows by actual time across UTC offsets', () => {
    render(
      <OrderAuditTrailCard
        colors={colors}
        events={[auditEvent({ created_at: '2026-12-03T12:59:00Z' })]}
        amendmentRefunds={[
          {
            id: 'refund-1',
            amount: 5,
            recordedAt: '2026-12-03T13:00:00+01:00',
          },
        ]}
        formatDate={(date) => date}
        formatPrice={price}
        isError={false}
        isLoading={false}
      />
    );
    expect(
      screen
        .getByText('Financial')
        .compareDocumentPosition(
          screen.getByRole('button', { name: 'Refund completed' })
        )
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('keeps a settled transaction visible when its date is unavailable', () => {
    const formatDate = vi.fn(String);
    render(
      <OrderAuditTrailCard
        colors={colors}
        events={[]}
        amendmentRefunds={[
          { id: 'refund', amount: 5000, recordedAt: 'invalid' },
        ]}
        formatDate={formatDate}
        formatPrice={price}
        isError={false}
        isLoading={false}
      />
    );
    expect(screen.getByText('Date unavailable')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Refund completed' })
    ).toHaveAttribute('aria-description', '−₦5,000, Date unavailable');
    expect(formatDate).not.toHaveBeenCalled();
  });

  it('does not render when there are no audit events', () => {
    render(
      <OrderAuditTrailCard
        colors={colors}
        events={[]}
        formatDate={() => 'Jun 26, 2026'}
        formatPrice={price}
        isError={false}
        isLoading={false}
      />
    );

    expect(screen.queryByText('Audit trail')).not.toBeInTheDocument();
    expect(screen.queryByText('Order details')).not.toBeInTheDocument();
  });

  it('renders a loading state while audit events load', () => {
    render(
      <OrderAuditTrailCard
        colors={colors}
        events={[]}
        formatDate={() => 'Jun 26, 2026'}
        formatPrice={price}
        isError={false}
        isLoading={true}
      />
    );

    expect(screen.getByText('Loading audit trail...')).toBeInTheDocument();
  });

  it('renders an error state when audit events cannot be loaded', () => {
    render(
      <OrderAuditTrailCard
        colors={colors}
        events={[]}
        formatDate={() => 'Jun 26, 2026'}
        formatPrice={price}
        isError={true}
        isLoading={false}
      />
    );

    expect(
      screen.getByText('Audit trail could not be loaded.')
    ).toBeInTheDocument();
  });
});
