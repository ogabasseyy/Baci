import 'server-only';

import { builderOnboardingConfigSchema } from '@/schemas/builder-onboarding-config';

export function getBuilderOnboardingConfig() {
  const config = builderOnboardingConfigSchema.safeParse({
    clientId: process.env.BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID,
    email: process.env.BACI_BUILDER_ONBOARDING_EMAIL?.trim().toLowerCase(),
    key: process.env.BACI_BUILDER_ONBOARDING_KEY,
  });
  return config.success ? config.data : null;
}
