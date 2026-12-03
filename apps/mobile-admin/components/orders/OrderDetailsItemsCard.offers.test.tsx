import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { colors, items, mocks } from './OrderDetailsItemsCard.test-support';

const { OrderDetailsItemsCard } = await import('./OrderDetailsItemsCard');

describe('OrderDetailsItemsCard offer details', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the selected offer grade, notes, and a truncated copyable ref', () => {
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount.toLocaleString('en-NG')}`}
        items={[
          {
            ...items[0],
            offer_id: '55555555-5555-4555-8555-555555555555',
            offer_grade: 'B',
            offer_condition_notes: 'Light wear',
          },
        ]}
        onSelectItem={vi.fn()}
      />
    );

    expect(screen.getByText('Offer: Grade B · Light wear')).toBeInTheDocument();
    expect(screen.getByText('ref 55555555')).toBeInTheDocument();
    expect(
      screen.queryByText(/55555555-5555-4555-8555-555555555555/)
    ).not.toBeInTheDocument();
  });

  it('copies the full offer id when the truncated ref is pressed', async () => {
    const onSelectItem = vi.fn();
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount.toLocaleString('en-NG')}`}
        items={[
          {
            ...items[0],
            offer_id: '55555555-5555-4555-8555-555555555555',
          },
        ]}
        onSelectItem={onSelectItem}
      />
    );

    fireEvent.click(screen.getByText('ref 55555555'));

    await vi.waitFor(() => {
      expect(mocks.setStringAsync).toHaveBeenCalledWith(
        '55555555-5555-4555-8555-555555555555'
      );
    });
    // The copy press must not bubble to the row select on web targets.
    expect(onSelectItem).not.toHaveBeenCalled();
  });

  it('alerts instead of failing silent when the clipboard write rejects', async () => {
    mocks.setStringAsync.mockRejectedValueOnce(new Error('denied'));
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount}`}
        items={[
          {
            ...items[0],
            offer_id: '55555555-5555-4555-8555-555555555555',
          },
        ]}
        onSelectItem={vi.fn()}
      />
    );

    fireEvent.click(screen.getByText('ref 55555555'));

    await vi.waitFor(() => {
      expect(mocks.alert).toHaveBeenCalledWith(
        'Copy failed',
        expect.stringContaining('Could not copy')
      );
    });
  });

  it('renders snapshot labels without a ref when the offer was deleted', () => {
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount.toLocaleString('en-NG')}`}
        items={[
          {
            ...items[0],
            offer_id: undefined,
            offer_grade: 'A',
            offer_condition_notes: 'Mint',
            offer_labels_snapshotted: true,
          },
        ]}
        onSelectItem={vi.fn()}
      />
    );

    expect(screen.getByText('Offer: Grade A · Mint')).toBeInTheDocument();
  });

  it('falls back to the immutable snapshot ref when the live offer was deleted', () => {
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount.toLocaleString('en-NG')}`}
        items={[
          {
            ...items[0],
            offer_id: undefined,
            offer_id_snapshot: '66666666-6666-4666-8666-666666666666',
            offer_grade: 'A',
            offer_condition_notes: 'Mint',
            offer_labels_snapshotted: true,
          },
        ]}
        onSelectItem={vi.fn()}
      />
    );

    expect(screen.getByText('Offer: Grade A · Mint')).toBeInTheDocument();
    expect(
      screen.getByText('ref 66666666 (deleted offer)')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Copy full offer reference 66666666-6666-4666-8666-666666666666',
      })
    ).toBeInTheDocument();
  });

  it('renders only the truncated ref when the offer labels are unresolved', () => {
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount.toLocaleString('en-NG')}`}
        items={[
          {
            ...items[0],
            offer_id: '55555555-5555-4555-8555-555555555555',
          },
        ]}
        onSelectItem={vi.fn()}
      />
    );

    expect(screen.queryByText(/Offer:/)).not.toBeInTheDocument();
    expect(screen.getByText('ref 55555555')).toBeInTheDocument();
  });

  it('exposes row semantics and an expanded copy target', () => {
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount}`}
        items={[
          {
            ...items[0],
            offer_id: '55555555-5555-4555-8555-555555555555',
          },
        ]}
        onSelectItem={vi.fn()}
      />
    );

    // The row select keeps button semantics with a label and hint.
    expect(
      screen.getByRole('button', { name: 'iPhone 15 Pro, quantity 2' })
    ).toBeInTheDocument();
    expect(mocks.pressable).toHaveBeenCalledWith(
      expect.objectContaining({
        accessibilityRole: 'button',
        accessibilityLabel: 'iPhone 15 Pro, quantity 2',
        accessibilityHint: 'Opens the details for this item',
      })
    );
    // The 12px copy control expands its touch area via hitSlop.
    expect(mocks.pressable).toHaveBeenCalledWith(
      expect.objectContaining({
        accessibilityLabel:
          'Copy full offer reference 55555555-5555-4555-8555-555555555555',
        hitSlop: 12,
      })
    );
  });

  it('stacks the copy control below the item row instead of beside it', () => {
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount}`}
        items={[
          {
            ...items[0],
            offer_id: '55555555-5555-4555-8555-555555555555',
          },
        ]}
        onSelectItem={vi.fn()}
      />
    );

    // The outer row View lays out as a column so the ref pressable
    // renders under the details, never as a squeezing side column.
    const styles = mocks.view.mock.calls.flatMap(([props]) =>
      Array.isArray(props.style) ? props.style : [props.style]
    );
    expect(styles).toContainEqual(
      expect.objectContaining({ flexDirection: 'column' })
    );
    const item = screen.getByRole('button', {
      name: 'iPhone 15 Pro, quantity 2',
    });
    const copy = screen.getByRole('button', {
      name: /Copy full offer reference/,
    });
    expect(item.nextElementSibling).toBe(copy);
  });
});
