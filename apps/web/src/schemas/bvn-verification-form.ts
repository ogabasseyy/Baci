import { z } from 'zod';

export const bvnFormSchema = z.object({
  bvn: z.string().regex(/^\d{11}$/, 'BVN must be exactly 11 digits'),
  firstName: z.string().trim().min(1, 'First name is required'),
  middleName: z.string().trim().max(100, 'Middle name is too long').optional(),
  lastName: z.string().trim().min(1, 'Last name is required'),
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth is required')
    .refine((val) => {
      const [year, month, day] = val.split('-').map(Number);
      // Use local midnight so this matches the HTML max attribute
      // (which uses toLocaleDateString). Mixing UTC here with local there
      // causes near-midnight off-by-one rejections for users in +UTC zones.
      const date = new Date(year, month - 1, day);
      if (
        date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day
      ) {
        return false;
      }
      const now = new Date();
      const todayLocal = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate()
      ).getTime();
      return date.getTime() < todayLocal;
    }, 'Date of birth must be a valid past date'),
  mobileNo: z
    .string()
    .regex(/^0\d{10}$/, 'Enter a valid 11-digit phone number starting with 0'),
});

export type BvnFormValues = z.input<typeof bvnFormSchema>;
