import { getCronSecret } from '@/env';
import { createJumiaOrderSyncPost } from './job-handler';

// Source-only: enabling needs a separately authorized Web scheduler database
// boundary and deployment. No privileged composition or schedule is shipped.
export const POST = createJumiaOrderSyncPost({
  enabled: () => false,
  getCronSecret,
});
