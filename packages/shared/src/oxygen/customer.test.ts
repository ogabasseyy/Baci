import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hasPositiveOxygenSalary,
  isValidOxygenBirthDate,
  isValidOxygenEmployerName,
  oxygenProbeCustomerSchema,
} from './customer';

const validCustomer = {
  accept_terms_and_condition: 'yes' as const,
  user_category: 'individual' as const,
  customer_personal_details: {
    external_identifier: '',
    first_name: 'Ada',
    last_name: 'Okon',
    middle_name: '',
    phone_number: '2348012345678',
    email: 'ada@example.com',
    bvn: '12345678901',
    nin: '12345678902',
    date_of_birth: '1990-02-10',
  },
  customer_bank_details: {
    bank_code: '058',
    bank_name: 'GT Bank',
    account_number: '0123456789',
    account_name: 'ADA OKON',
  },
  customer_employment_details: {
    employment_status: 'EMPLOYED' as const,
    name_of_employer: 'Acme Corp',
    salary_amount: '250000',
    salary_date: 25,
  },
};

afterEach(() => {
  vi.useRealTimers();
});

describe('oxygenProbeCustomerSchema and validators', () => {
  it('enforces real calendar dates at least 18 years old', () => {
    const today = new Date('2026-12-10T12:00:00.000Z');
    expect(isValidOxygenBirthDate('2008-12-10', today)).toBe(true);
    expect(isValidOxygenBirthDate('2008-12-11', today)).toBe(false);
    expect(isValidOxygenBirthDate('2026-12-10', today)).toBe(false);
    expect(isValidOxygenBirthDate('1990-02-30', today)).toBe(false);
    expect(isValidOxygenBirthDate('1899-12-31', today)).toBe(false);
  });

  it('requires strictly positive decimal salaries', () => {
    expect(hasPositiveOxygenSalary('0')).toBe(false);
    expect(hasPositiveOxygenSalary('0.00')).toBe(false);
    expect(hasPositiveOxygenSalary('000')).toBe(false);
    expect(hasPositiveOxygenSalary('0.50')).toBe(true);
    expect(hasPositiveOxygenSalary('250000')).toBe(true);
  });

  it('requires employer name only when employment status is EMPLOYED', () => {
    expect(isValidOxygenEmployerName('EMPLOYED', '')).toBe(false);
    expect(isValidOxygenEmployerName('EMPLOYED', '   ')).toBe(false);
    expect(isValidOxygenEmployerName('EMPLOYED', 'Acme Corp')).toBe(true);
    expect(isValidOxygenEmployerName('SELF_EMPLOYED', '')).toBe(true);
    expect(isValidOxygenEmployerName('UNEMPLOYED', '')).toBe(true);
    expect(isValidOxygenEmployerName('PENSIONER', '')).toBe(true);
  });

  it('rejects zero salary, blank employer for EMPLOYED, and underage DOB in full payload', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T12:00:00.000Z'));

    expect(oxygenProbeCustomerSchema.safeParse(validCustomer).success).toBe(
      true
    );
    expect(
      oxygenProbeCustomerSchema.safeParse({
        ...validCustomer,
        customer_employment_details: {
          ...validCustomer.customer_employment_details,
          name_of_employer: '   ',
        },
      }).success
    ).toBe(false);
    expect(
      oxygenProbeCustomerSchema.safeParse({
        ...validCustomer,
        customer_employment_details: {
          ...validCustomer.customer_employment_details,
          salary_amount: '0.00',
        },
      }).success
    ).toBe(false);
    expect(
      oxygenProbeCustomerSchema.safeParse({
        ...validCustomer,
        customer_personal_details: {
          ...validCustomer.customer_personal_details,
          date_of_birth: '2015-01-01',
        },
      }).success
    ).toBe(false);
  });
});
