import { z } from 'zod';

export const oxygenEligibilityExplanationHeader =
  'x-oxygen-eligibility-explanation';
export const oxygenPhoneHandoffHeader = 'x-oxygen-phone-handoff';
export const oxygenProviderRejectionCode = 'OXYGEN_PROVIDER_REJECTION';

export const oxygenProviderRejectionSchema = z.object({
  code: z.literal(oxygenProviderRejectionCode),
  providerMessage: z.string().trim().min(1).max(300),
});

export type OxygenProviderRejection = z.infer<
  typeof oxygenProviderRejectionSchema
>;
