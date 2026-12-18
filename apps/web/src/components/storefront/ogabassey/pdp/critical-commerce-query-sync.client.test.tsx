import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OgabasseyPdpCriticalQuerySync } from './critical-commerce-query-sync.client';
import { OgabasseyPdpCriticalQuerySyncContext } from './critical-commerce-state-context.client';

describe('OgabasseyPdpCriticalQuerySync', () => {
  it('synchronizes query selection once per canonical key and deduplicates attribute-order permutations', () => {
    const syncQuerySelection = vi.fn();

    const { container, rerender } = render(
      <OgabasseyPdpCriticalQuerySyncContext.Provider value={syncQuerySelection}>
        <OgabasseyPdpCriticalQuerySync
          initialOfferId="offer-used"
          initialVariantSelection={{
            attributes: { color: 'Black', storage: '256GB' },
            condition: 'used',
            variantId: 'var-1',
          }}
          routeOfferMissing={false}
        />
      </OgabasseyPdpCriticalQuerySyncContext.Provider>
    );

    expect(container).toBeEmptyDOMElement();
    expect(syncQuerySelection).toHaveBeenCalledTimes(1);

    rerender(
      <OgabasseyPdpCriticalQuerySyncContext.Provider value={syncQuerySelection}>
        <OgabasseyPdpCriticalQuerySync
          initialOfferId="offer-used"
          initialVariantSelection={{
            attributes: { storage: '256GB', color: 'Black' },
            condition: 'used',
            variantId: 'var-1',
          }}
          routeOfferMissing={false}
        />
      </OgabasseyPdpCriticalQuerySyncContext.Provider>
    );

    expect(syncQuerySelection).toHaveBeenCalledTimes(1);

    rerender(
      <OgabasseyPdpCriticalQuerySyncContext.Provider value={syncQuerySelection}>
        <OgabasseyPdpCriticalQuerySync canonicalReset />
      </OgabasseyPdpCriticalQuerySyncContext.Provider>
    );

    expect(syncQuerySelection).toHaveBeenCalledTimes(2);
    expect(syncQuerySelection).toHaveBeenLastCalledWith({
      canonicalReset: true,
      initialOfferId: undefined,
      initialVariantSelection: undefined,
      routeOfferMissing: undefined,
    });
  });

  it('safely renders null outside OgabasseyPdpCriticalQuerySyncContext', () => {
    const { container } = render(
      <OgabasseyPdpCriticalQuerySync initialOfferId="offer-1" />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('signals pending on unmount so Suspense-driven navigations re-arm the purchase gate', () => {
    const syncQuerySelection = vi.fn();

    const { unmount } = render(
      <OgabasseyPdpCriticalQuerySyncContext.Provider value={syncQuerySelection}>
        <OgabasseyPdpCriticalQuerySync initialOfferId="offer-1" />
      </OgabasseyPdpCriticalQuerySyncContext.Provider>
    );

    expect(syncQuerySelection).toHaveBeenCalledTimes(1);
    unmount();

    expect(syncQuerySelection).toHaveBeenCalledTimes(2);
    expect(syncQuerySelection).toHaveBeenLastCalledWith({ pending: true });
  });
});
