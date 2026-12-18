import { EmailSchema } from '@/lib/validation/auth-schemas';

// Match both storefront OTP endpoints and the shipping form before sending.
export const checkoutIdentityEmailSchema = EmailSchema.max(254);
