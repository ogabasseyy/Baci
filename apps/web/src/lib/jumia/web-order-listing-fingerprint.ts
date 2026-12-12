import 'server-only';
import { createHash } from 'node:crypto';
import { stableStringify } from '@/lib/stable-stringify';
import type { JumiaOrder } from '@/schemas/jumia';

export function getJumiaOrderListingFingerprint(order: JumiaOrder): string {
  // Hash the entire parsed listing, including nested and optional fields, so
  // updating a mapper cannot silently leave a newly consumed field unbound.
  // v1 uses UTF-8 of a domain separator and stable JSON, not raw wire bytes.
  const digest = createHash('sha256')
    .update('jumia-order-listing/v1\0', 'utf8')
    .update(stableStringify(order), 'utf8')
    .digest('hex');
  return `v1:sha256:${digest}`;
}
