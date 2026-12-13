import { vi } from 'vitest';
import type {
  JumiaAcceptedStockReceipt,
  JumiaStockLifecycleObservation,
  JumiaStockLifecycleSelection,
} from './web-stock-issued-work';
import { runJumiaWebStockRecoveryStep } from './web-stock-recovery-step';

export const now = 1_800_000_000_000;
export const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const marketplace = { marketplaceKey: 'jumia-ng', countryCode: 'NG' };
export const modes = ['oauth', 'self_authorization'] as const;
export const committed = (value: unknown) => ({ status: 'committed', value });

export function fixture(mode: (typeof modes)[number] = 'oauth') {
  const scope = {
    environment: 'staging',
    merchantId: id(1),
    integrationId: id(2),
    shopId: id(3),
    grantRevision: '8',
    ...(mode === 'oauth'
      ? { connectionType: mode, familyId: id(4) }
      : { connectionType: mode, authorizationId: id(5), ...marketplace }),
  } satisfies JumiaStockLifecycleSelection['scope'];
  const selected = {
    scope,
    marketplace,
    mappingId: id(6),
    sellerSku: ' SKU-é ',
  };
  const original: JumiaStockLifecycleObservation = {
    scope,
    leaseId: id(7),
    shopId: scope.shopId,
    orderCountries: ['NG'],
    stockMarketplace: marketplace,
    observedAt: now - 100,
    expiresAt: now + 8_000,
  };
  const fresh = {
    ...original,
    leaseId: id(8),
    observedAt: now + 1,
    expiresAt: now + 9_000,
  };
  const reuse = {
    kind: 'reuse_new',
    batchId: id(9),
    proofId: id(10),
    proofExpiresAt: now + 6_000,
    observationId: original.leaseId,
  };
  const reconcile = {
    kind: 'reconcile',
    batchId: id(9),
    attemptId: id(11),
    feedId: id(12),
    observationId: original.leaseId,
    mappingId: selected.mappingId,
    sellerSku: selected.sellerSku,
    marketplace,
  };
  const accepted = {
    status: 'accepted',
    batchId: id(9),
    attemptId: id(11),
    feedId: id(12),
    observationId: original.leaseId,
  } satisfies JumiaAcceptedStockReceipt;
  const ports = {
    read_native_issued_stock_work_hint: vi.fn<() => Promise<unknown>>(() =>
      Promise.resolve(committed(reuse))
    ),
    readOriginalObservation: vi.fn<() => Promise<unknown>>(() =>
      Promise.resolve(original)
    ),
    observeFresh: vi.fn(() => {
      vi.mocked(Date.now).mockReturnValue(now + 2);
      return Promise.resolve(fresh);
    }),
    sendIssued: vi.fn<() => Promise<JumiaAcceptedStockReceipt | null>>(() =>
      Promise.resolve(accepted)
    ),
    reconcileAccepted: vi.fn<() => Promise<'held' | 'settled'>>(() =>
      Promise.resolve('settled')
    ),
  };
  const controller = new AbortController();
  const signal = controller.signal;
  return {
    run: () => runJumiaWebStockRecoveryStep({ selected, ports, signal }),
    selected,
    original,
    fresh,
    reuse,
    reconcile,
    accepted,
    controller,
    signal,
    ports,
  };
}
