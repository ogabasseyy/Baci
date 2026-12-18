'use client';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OxygenDialogClosedFallback } from './OxygenDialogClosedFallback';

describe('OxygenDialogClosedFallback', () => {
  it('reopens the application on Continue and hides exit until confirmed', () => {
    const onContinue = vi.fn();
    render(
      <OxygenDialogClosedFallback
        onContinue={onContinue}
        canExit={false}
        onChooseAnotherPaymentMethod={vi.fn()}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Continue application' })
    );
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole('button', { name: 'Choose another payment method' })
    ).toBeNull();
  });

  it('renders and invokes Choose another payment method when exit is confirmed', () => {
    const onChoose = vi.fn();
    render(
      <OxygenDialogClosedFallback
        onContinue={vi.fn()}
        canExit
        onChooseAnotherPaymentMethod={onChoose}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Choose another payment method' })
    );
    expect(onChoose).toHaveBeenCalledTimes(1);
  });
});
