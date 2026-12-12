import { item, order } from './order-sync.test-helpers';
import {
  buildJumiaCanonicalFields,
  buildJumiaImportItemFields,
} from './order-sync-import-fields';
import { buildJumiaProviderCacheFrame } from './order-sync-mappers';

export const lease = '00000000-0000-4000-8000-000000000001';
export const upper = '2026-04-25T08:05:00Z';
const listingFingerprint = `v1:sha256:${'a'.repeat(64)}`;
export const window = {
  leaseId: lease,
  credentialVersion: '1',
  scope: {
    merchantId: '00000000-0000-4000-8000-000000000002',
    integrationId: '00000000-0000-4000-8000-000000000003',
    shopId: item.shopId,
    countryCode: 'NG',
    marketplaceKey: 'market-ng',
    authorizationId: '00000000-0000-4000-8000-000000000004',
    environment: 'staging' as const,
  },
  priorCursor: '2026-04-25T08:00:00Z',
  updatedAfter: '2026-04-25T07:50:00Z',
  updatedBefore: upper,
  members: [
    {
      orderId: order.id,
      updatedAt: order.updatedAt,
      listingFingerprint,
      totalItems: 1,
    },
  ],
};
export const canonical = {
  canonicalId: '00000000-0000-4000-8000-000000000005',
  jumiaOrderId: order.id,
};
const projection = buildJumiaCanonicalFields(order, [item]);
const lines = buildJumiaImportItemFields([item]);
const frame = buildJumiaProviderCacheFrame(order, [item]);
export const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
export const durability = "SET LOCAL synchronous_commit = 'on'";
export const attestSql =
  'SELECT jumia_order_private.attest_work_window(p_request => $1::jsonb) AS result';
export const importSql =
  'SELECT jumia_order_private.import_work_member_with_cache(p_lease => $1::uuid,p_order => $2::text,p_listing => $3::text,p_projection => $4::jsonb,p_items => $5::jsonb,p_cache_frame => $6::jsonb) AS result';
export const sampleSql =
  'SELECT jumia_order_private.verify_completed_work_member_sample(p_lease => $1::uuid,p_order => $2::text,p_listing => $3::text,p_projection => $4::jsonb,p_items => $5::jsonb,p_cache_frame => $6::jsonb) AS result';
export const sampleValues = [
  lease,
  order.id,
  listingFingerprint,
  JSON.stringify(projection),
  JSON.stringify(lines),
  JSON.stringify(frame),
];
export const finishSql =
  'SELECT jumia_order_private.finish_work_window(p_lease => $1::uuid,p_upper => $2::timestamptz) AS result';

export const importArgs = {
  p_lease: lease,
  p_order: order.id,
  p_listing: listingFingerprint,
  p_projection: projection,
  p_items: lines,
  p_cache_frame: frame,
};
