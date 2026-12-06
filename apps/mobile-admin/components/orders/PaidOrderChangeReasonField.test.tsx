import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { PaidOrderChangeReasonField } from './PaidOrderChangeReasonField';

vi.mock('@/hooks/useTheme', async () => {
  const { COLORS } = await import('@/constants/theme');
  return { useTheme: () => ({ colors: COLORS }) };
});

function ReasonField() {
  const [reason, setReason] = useState('');
  const [agreed, setAgreed] = useState(false);
  return (
    <PaidOrderChangeReasonField
      reason={reason}
      onChange={setReason}
      disabled={false}
      customerAgreed={agreed}
      onToggleAgreement={() => setAgreed(!agreed)}
    />
  );
}

it('fills the reason on the first tap and keeps consent separate', () => {
  render(<ReasonField />);
  const input = screen.getByRole('textbox', { name: 'Reason for the change' });
  const suggestion = 'Customer requested an upgrade';
  expect(
    screen.queryByRole('button', { name: suggestion })
  ).not.toBeInTheDocument();
  input.focus();
  fireEvent.change(input, { target: { value: 'upgrade' } });
  fireEvent.click(screen.getByRole('button', { name: suggestion }));
  expect(input).toHaveValue(suggestion);
  expect(input).not.toHaveFocus();
  expect(
    screen.queryByRole('button', { name: suggestion })
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Customer agreed/ }));
  expect(input).toHaveValue(suggestion);
});
