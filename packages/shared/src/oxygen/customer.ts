import { z } from 'zod';
import { isValidOxygenBirthDate } from './birth-date-validation';
import { OXYGEN_MAX_EMPLOYER_NAME_LENGTH } from './customer-constants';
import { isValidOxygenEmployerName } from './employer-name-validation';
import { hasPositiveOxygenSalary } from './positive-salary';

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
      name_of_employer: z.string().max(OXYGEN_MAX_EMPLOYER_NAME_LENGTH),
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
