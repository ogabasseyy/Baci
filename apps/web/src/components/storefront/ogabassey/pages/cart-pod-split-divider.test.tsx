import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CartPodSplitDivider } from './cart-pod-split-divider';

describe('CartPodSplitDivider', () => {
  it('explains the 2 delivery fees trade-off and wires Prepay for all and Remove online-only actions', () => {
    const onPrepayAll = vi.fn();
    const onRemoveOnlineItems = vi.fn();

    render(
      <CartPodSplitDivider
        combinedTotal={1988000}
        onlineItemCount={1}
        onPrepayAll={onPrepayAll}
        onRemoveOnlineItems={onRemoveOnlineItems}
      />
    );

    expect(
      screen.getByText(/Separate checkouts apply 2 delivery fees/i)
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /Prepay for all.*1 delivery fee/i })
    );
    expect(onPrepayAll).toHaveBeenCalledOnce();

    fireEvent.click(
      screen.getByRole('button', { name: /Remove online-only item/i })
    );
    expect(onRemoveOnlineItems).toHaveBeenCalledOnce();
  });
});
