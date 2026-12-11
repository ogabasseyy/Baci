'use client';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OxygenPaymentExitButton } from './OxygenPaymentExitButton';

describe('OxygenPaymentExitButton', () => {
  it('renders nothing when no exit callback is provided', () => {
    const { container } = render(<OxygenPaymentExitButton />);
    expect(container.firstChild).toBeNull();
  });

  it('calls onChooseAnotherPaymentMethod when clicked', () => {
    const onChoose = vi.fn();
    render(<OxygenPaymentExitButton onChooseAnotherPaymentMethod={onChoose} />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Choose another payment method' })
    );
    expect(onChoose).toHaveBeenCalledTimes(1);
  });
});
