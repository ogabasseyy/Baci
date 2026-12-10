import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OxygenBirthDateField } from './OxygenBirthDateField';

afterEach(() => {
  vi.useRealTimers();
});

it('opens from the field and offers direct year selection with themed calendar controls', () => {
  render(
    <form aria-label="Identity">
      <OxygenBirthDateField defaultValue="1990-02-10" />
    </form>
  );
  const field = screen.getByLabelText('Date of birth');
  expect(field).toHaveValue('10/02/1990');
  fireEvent.click(field);
  expect(screen.getByRole('combobox', { name: 'Birth year' })).toHaveValue(
    '1990'
  );
  fireEvent.change(screen.getByRole('combobox', { name: 'Birth year' }), {
    target: { value: '1985' },
  });
  expect(screen.getByRole('combobox', { name: 'Birth year' })).toHaveValue(
    '1985'
  );
  fireEvent.click(
    screen.getByRole('gridcell', { name: /Choose Friday, February 15th, 1985/ })
  );
  expect(field).toHaveValue('15/02/1985');
  expect(
    new FormData(screen.getByRole('form') as HTMLFormElement).get(
      'date_of_birth'
    )
  ).toBe('1985-02-15');
  fireEvent.click(field);
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.queryByRole('combobox', { name: 'Birth year' })).toBeNull();
  expect(
    new FormData(screen.getByRole('form') as HTMLFormElement).get(
      'date_of_birth'
    )
  ).toBe('1985-02-15');
});

it('accepts manual dates, rejects impossible dates and never submits a stale saved date', () => {
  render(
    <form aria-label="Identity">
      <OxygenBirthDateField defaultValue="1990-02-10" />
    </form>
  );
  const form = screen.getByRole('form') as HTMLFormElement;
  const field = screen.getByLabelText('Date of birth') as HTMLInputElement;
  fireEvent.change(field, { target: { value: '31/02/1990' } });
  expect(field.checkValidity()).toBe(false);
  expect(new FormData(form).get('date_of_birth')).toBe('');
  fireEvent.change(field, { target: { value: '29/02/1992' } });
  expect(field.checkValidity()).toBe(true);
  expect(new FormData(form).get('date_of_birth')).toBe('1992-02-29');
  fireEvent.change(field, { target: { value: '01/01/2999' } });
  expect(field.checkValidity()).toBe(false);
  expect(new FormData(form).get('date_of_birth')).toBe('');
  const currentYear = String(new Date().getFullYear());
  fireEvent.change(field, { target: { value: `01/01/${currentYear}` } });
  expect(field.checkValidity()).toBe(false);
  expect(field.validationMessage).toMatch(/at least 18 years old/i);
  expect(new FormData(form).get('date_of_birth')).toBe('');
  fireEvent.change(field, { target: { value: '01/01/1899' } });
  expect(field.checkValidity()).toBe(false);
  expect(new FormData(form).get('date_of_birth')).toBe('');
});

it('keeps the calendar control connected to the date field', () => {
  render(<OxygenBirthDateField defaultValue="1990-02-10" />);
  const field = screen.getByLabelText('Date of birth');
  const button = screen.getByRole('button', { name: 'Choose date of birth' });
  expect(field).toHaveValue('10/02/1990');
  expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  expect(button.querySelector('svg')?.getAttribute('class')).toContain(
    'actionIcon'
  );
});

it('aligns picker cap and DOB validation at UTC day boundaries and leap days', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-09T23:30:00.000Z'));

  const view = render(<OxygenBirthDateField />);
  const field = screen.getByLabelText('Date of birth') as HTMLInputElement;
  fireEvent.click(field);
  fireEvent.change(screen.getByRole('combobox', { name: 'Birth year' }), {
    target: { value: '2008' },
  });
  fireEvent.change(screen.getByRole('combobox', { name: 'Birth month' }), {
    target: { value: '11' },
  });
  expect(
    screen.getByRole('gridcell', {
      name: /Choose Tuesday, December 9th, 2008/,
    })
  ).not.toHaveAttribute('aria-disabled', 'true');
  expect(
    screen.getByRole('gridcell', {
      name: /Not available Wednesday, December 10th, 2008/,
    })
  ).toHaveAttribute('aria-disabled', 'true');
  fireEvent.change(field, { target: { value: '09/12/2008' } });
  expect(field.checkValidity()).toBe(true);
  fireEvent.change(field, { target: { value: '10/12/2008' } });
  expect(field.checkValidity()).toBe(false);
  view.unmount();

  vi.setSystemTime(new Date('2028-02-29T12:00:00.000Z'));
  render(<OxygenBirthDateField />);
  const leapField = screen.getByLabelText('Date of birth') as HTMLInputElement;
  fireEvent.click(leapField);
  const yearSelect = screen.getByRole('combobox', { name: 'Birth year' });
  expect(yearSelect.querySelector('option[value="2010"]')).toBeInTheDocument();
  expect(yearSelect.querySelector('option[value="2011"]')).toBeNull();
  fireEvent.change(yearSelect, { target: { value: '2010' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Birth month' }), {
    target: { value: '1' },
  });
  expect(
    screen.getByRole('gridcell', {
      name: /Choose Sunday, February 28th, 2010/,
    })
  ).not.toHaveAttribute('aria-disabled', 'true');
  fireEvent.change(screen.getByRole('combobox', { name: 'Birth month' }), {
    target: { value: '2' },
  });
  expect(
    screen.getByRole('gridcell', {
      name: /Not available Monday, March 1st, 2010/,
    })
  ).toHaveAttribute('aria-disabled', 'true');
  fireEvent.change(leapField, { target: { value: '28/02/2010' } });
  expect(leapField.checkValidity()).toBe(true);
  fireEvent.change(leapField, { target: { value: '01/03/2010' } });
  expect(leapField.checkValidity()).toBe(false);
});
