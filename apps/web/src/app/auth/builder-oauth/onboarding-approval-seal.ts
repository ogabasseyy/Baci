import 'server-only';

import { createHmac } from 'node:crypto';
import { parseBuilderOnboardingKey } from '@/lib/builder-connector/parse-builder-onboarding-key';
import type { ApprovedFlow } from './onboarding-intent';

export function signOnboardingApproval(flow: ApprovedFlow, key: string) {
  return createHmac('sha256', parseBuilderOnboardingKey(key))
    .update('baci.builder.onboarding.approval.v1')
    .update('\0')
    .update(flow.email)
    .update('\0')
    .update(flow.token)
    .digest('base64url');
}
