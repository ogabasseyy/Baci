import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PayForMeFields } from './PayForMeFields';

describe('PayForMeFields', () => {
  it('updates optional payer name, email, and note fields', () => {
    const onChange = vi.fn();
    render(
      <PayForMeFields
        details={{ name: '', contact: '', note: '' }}
        onChange={onChange}
      />
    );

    fireEvent.change(screen.getByLabelText(/Payer's Name/i), {
      target: { value: 'Tunde' },
    });
    expect(onChange).toHaveBeenCalledWith({
      name: 'Tunde',
      contact: '',
      note: '',
    });

    fireEvent.change(screen.getByLabelText(/Personal Note/i), {
      target: { value: 'Birthday gift' },
    });
    expect(onChange).toHaveBeenCalledWith({
      name: '',
      contact: '',
      note: 'Birthday gift',
    });
  });

  it('shows validation alert for malformed non-empty email', () => {
    render(
      <PayForMeFields
        details={{ name: 'Tunde', contact: 'not-an-email', note: '' }}
        onChange={vi.fn()}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/valid email address/i);
  });
});
