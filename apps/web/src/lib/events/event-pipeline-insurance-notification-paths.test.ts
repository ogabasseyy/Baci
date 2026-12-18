import { describe, expect, it } from 'vitest';
import {
  eventPipelineInsuranceNotificationAdminPaths,
  eventPipelineInsuranceNotificationCredentialPaths,
} from './event-pipeline-insurance-notification-paths';

describe('event-pipeline-insurance-notification-paths', () => {
  it('registers non-empty admin notification paths terminating in admin.ts', () => {
    expect(eventPipelineInsuranceNotificationAdminPaths).toHaveLength(10);
    for (const path of eventPipelineInsuranceNotificationAdminPaths) {
      expect(path.at(-1)).toBe('apps/web/src/lib/supabase/admin.ts');
    }
  });

  it('registers non-empty credential notification paths terminating in env.ts', () => {
    expect(eventPipelineInsuranceNotificationCredentialPaths).toHaveLength(21);
    for (const path of eventPipelineInsuranceNotificationCredentialPaths) {
      expect(path.at(-1)).toBe('apps/web/src/env.ts');
    }
  });
});
