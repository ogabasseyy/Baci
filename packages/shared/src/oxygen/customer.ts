import { z } from 'zod';

export const OXYGEN_MINIMUM_APPLICANT_AGE = 18;
const OXYGEN_MINIMUM_BIRTH_YEAR = 1900;
const OXYGEN_SALARY_PATTERN = /^\d+(\.\d{1,2})?$/;

/** Validates an ISO `YYYY-MM-DD` date of birth for a real calendar date at least 18 years old. */
export function isValidOxygenBirthDate(
  value: string,
  today = new Date()
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day || year < OXYGEN_MINIMUM_BIRTH_YEAR) {
    return false;
  }
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day
  ) {
    return false;
  }
  const cutoffYear = today.getUTCFullYear() - OXYGEN_MINIMUM_APPLICANT_AGE;
  const cutoffMonth = today.getUTCMonth() + 1;
  const cutoffDay = today.getUTCDate();
  if (year > cutoffYear) return false;
  if (year < cutoffYear) return true;
  if (month !== cutoffMonth) return month < cutoffMonth;
  return day <= cutoffDay;
}

/** Ensures salary matches Oxygen's decimal format and is strictly positive (`> 0`). */
export function hasPositiveOxygenSalary(value: string): boolean {
  if (!OXYGEN_SALARY_PATTERN.test(value)) return false;
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0;
}

/** Requires an employer name when employment status is `EMPLOYED`. */
export function isValidOxygenEmployerName(
  employmentStatus: string | undefined,
  employerName: string | undefined
): boolean {
  const normalized = (employerName ?? '').trim();
  if ((employerName ?? '').length > 150) return false;
  return employmentStatus !== 'EMPLOYED' || normalized.length > 0;
}

// Manual probe mirrors published fields, not an asserted required-field matrix.
export const oxygenProbeCustomerSchema = z.object({
  accept_terms_and_condition: z.literal('yes'),
  user_category: z.literal('individual'),
  customer_personal_details: z.object({
    external_identifier: z.string().max(100),
    first_name: z.string().trim().min(1).max(100),
    last_name: z.string().trim().min(1).max(100),
    middle_name: z.string().max(100),
    phone_number: z.string().regex(/^234\d{10}$/),
    email: z.email(),
    bvn: z.string().regex(/^\d{11}$/),
    nin: z.string().regex(/^\d{11}$/),
    date_of_birth: z.iso
      .date()
      .refine(
        (value) => isValidOxygenBirthDate(value),
        'You must be at least 18 years old to apply.'
      ),
  }),
  customer_bank_details: z.object({
    bank_code: z.string().min(1).max(20),
    bank_name: z.string().trim().min(1).max(100),
    account_number: z.string().regex(/^\d{10}$/),
    account_name: z.string().trim().min(1).max(150),
  }),
  customer_employment_details: z
    .object({
      employment_status: z.enum([
        'EMPLOYED',
        'PENSIONER',
        'SELF_EMPLOYED',
        'UNEMPLOYED',
      ]),
      name_of_employer: z.string().max(150),
      salary_amount: z
        .string()
        .refine(
          hasPositiveOxygenSalary,
          'Enter a monthly income greater than zero.'
        ),
      salary_date: z.number().int().min(1).max(31),
    })
    .superRefine((details, ctx) => {
      if (
        !isValidOxygenEmployerName(
          details.employment_status,
          details.name_of_employer
        )
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['name_of_employer'],
          message: 'Enter your employer name.',
        });
      }
    }),
});
