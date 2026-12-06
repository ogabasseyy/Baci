import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProformaInvoiceFields } from './ProformaInvoiceFields';

describe('ProformaInvoiceFields', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the 1, 3, 7, and 14 day preset chips with 14 days selected by default', () => {
    const setInvoiceDueDays = vi.fn();
    render(<ProformaInvoiceFields setInvoiceDueDays={setInvoiceDueDays} />);

    const radio14 = screen.getByRole('radio', { name: '14 days' });
    const radio3 = screen.getByRole('radio', { name: '3 days' });

    expect(radio14).toHaveAttribute('aria-checked', 'true');
    expect(radio3).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('20 Dec 2026')).toBeInTheDocument();

    fireEvent.click(radio3);
    expect(setInvoiceDueDays).toHaveBeenCalledWith(3);
  });

  it('updates the displayed due date preview when invoiceDueDays changes', () => {
    render(
      <ProformaInvoiceFields
        invoiceDueDays={1}
        setInvoiceDueDays={vi.fn()}
      />
    );

    expect(screen.getByRole('radio', { name: '1 day' })).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(screen.getByText('7 Dec 2026')).toBeInTheDocument();
  });
});
