import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { OxygenEmploymentFields } from './OxygenEmploymentFields';

it('formats income with commas while preserving the raw amount for submission', () => {
  render(
    <form aria-label="Income">
      <OxygenEmploymentFields defaults={{ salary_amount: '500000.50' }} />
    </form>
  );
  const input = screen.getByLabelText('Monthly income (₦)');
  expect(input).toHaveValue('500,000.50');
  fireEvent.change(input, { target: { value: '1000000000' } });
  expect(input).toHaveValue('1,000,000,000');
  expect(
    new FormData(
      screen.getByRole('form', { name: 'Income' }) as HTMLFormElement
    ).get('salary_amount')
  ).toBe('1000000000');
  fireEvent.change(input, { target: { value: '1,234.56' } });
  expect(input).toHaveValue('1,234.56');
  expect(input).toBeValid();
  fireEvent.change(input, { target: { value: '1,234.567' } });
  expect(input).toHaveValue('1,234.56');
  expect(
    new FormData(
      screen.getByRole('form', { name: 'Income' }) as HTMLFormElement
    ).get('salary_amount')
  ).toBe('1234.56');
});
it('offers clear monthly paydays while submitting numeric days', () => {
  render(
    <form aria-label="Income">
      <OxygenEmploymentFields defaults={{ salary_date: '21' }} />
    </form>
  );
  const day = screen.getByLabelText('When are you paid?');
  expect(day).toHaveValue('21');
  for (const name of [
    '1st of every month',
    '2nd of every month',
    '3rd of every month',
    '11th of every month',
    '12th of every month',
    '13th of every month',
    '31st of every month',
  ])
    expect(screen.getByRole('option', { name })).toBeInTheDocument();
  fireEvent.change(day, { target: { value: '31' } });
  expect(
    new FormData(
      screen.getByRole('form', { name: 'Income' }) as HTMLFormElement
    ).get('salary_date')
  ).toBe('31');
  expect(day).toHaveClass('appearance-none', 'pr-10');
});

it('rejects zero monthly income and requires non-whitespace employer only when employed', () => {
  render(
    <form aria-label="Income">
      <OxygenEmploymentFields defaults={{}} />
    </form>
  );
  const status = screen.getByLabelText('Employment status');
  const employer = screen.getByLabelText('Employer') as HTMLInputElement;
  const income = screen.getByLabelText(
    'Monthly income (₦)'
  ) as HTMLInputElement;

  expect(employer).toBeRequired();
  fireEvent.change(employer, { target: { value: '   ' } });
  expect(employer.checkValidity()).toBe(false);
  fireEvent.change(employer, { target: { value: 'Acme Ltd' } });
  expect(employer.checkValidity()).toBe(true);

  fireEvent.change(status, { target: { value: 'SELF_EMPLOYED' } });
  fireEvent.change(employer, { target: { value: '' } });
  expect(employer).not.toBeRequired();
  expect(employer.checkValidity()).toBe(true);

  fireEvent.change(income, { target: { value: '0' } });
  expect(income.checkValidity()).toBe(false);
  expect(income.validationMessage).toMatch(/greater than zero/i);
  fireEvent.change(income, { target: { value: '0.00' } });
  expect(income.checkValidity()).toBe(false);
  fireEvent.change(income, { target: { value: '100' } });
  expect(income.checkValidity()).toBe(true);
});

it('treats an empty saved employment_status as EMPLOYED outside conversation mode', () => {
  render(
    <form aria-label="Income">
      <OxygenEmploymentFields defaults={{ employment_status: '' }} />
    </form>
  );
  const status = screen.getByLabelText(
    'Employment status'
  ) as HTMLSelectElement;
  const employer = screen.getByLabelText('Employer') as HTMLInputElement;
  expect(status.value).toBe('EMPLOYED');
  expect(employer).toBeRequired();
  expect(employer.checkValidity()).toBe(false);
});
