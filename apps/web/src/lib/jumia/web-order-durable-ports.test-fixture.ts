import { order } from './order-sync.test-helpers';
import type { ExecuteJumiaOrderSql } from './web-order-durable-ports';
import {
  canonicalId,
  checkpoint,
  leaseId,
  readyWindow,
  row,
} from './web-order-sync.test-helpers';

export const fingerprint =
  'v1:sha256:7c229c4cd9b312d28717ef54fa5d7a7aa5624a484dfe5eb1a8abc807d2b745ee';
export const window = {
  leaseId,
  credentialVersion: '1',
  scope: {
    environment: 'staging' as const,
    merchantId: row.merchant_id,
    integrationId: row.id,
    authorizationId: row.jumia_authorization_id,
    countryCode: 'NG',
    shopId: 'shop-1',
    marketplaceKey: 'NG-RETAIL',
  },
  priorCursor: row.last_sync_at,
  updatedAfter: '2026-04-25T06:50:00Z',
  updatedBefore: checkpoint,
  members: [
    {
      orderId: order.id,
      updatedAt: '2026-04-25T08:02:00.000Z',
      listingFingerprint: fingerprint,
      totalItems: 1,
    },
  ],
};
export function sqlDefaults(
  ...[operation, args]: Parameters<ExecuteJumiaOrderSql>
) {
  switch (operation) {
    case 'attest_work_window':
      return Promise.resolve(readyWindow(args.p_request));
    case 'import_work_member_with_cache':
      return Promise.resolve({ canonicalId, jumiaOrderId: order.id });
    case 'finish_work_window':
    case 'record_native_order_read_pressure':
    case 'verify_completed_work_member_sample':
      return Promise.resolve(true);
  }
}
