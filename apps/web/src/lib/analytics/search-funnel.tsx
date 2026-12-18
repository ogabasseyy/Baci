'use client';
import { type MouseEvent, type ReactNode, useEffect, useRef } from 'react';
import { useCookieConsent } from '@/components/storefront/use-cookie-consent';
import { isAnalyticsAllowed } from '@/lib/analytics-consent';
import { searchCheckoutRef } from './search-checkout-ref';
import { sendTrackedEvent } from './send-tracked-event';

type Props = {
  merchantId: string;
  query: string;
  count: number;
  page: number;
  resultKey?: string;
  children?: ReactNode;
};
export function SearchFunnel({
  merchantId,
  query,
  count,
  page,
  resultKey,
  children,
}: Props) {
  const allowed = useCookieConsent()?.analytics === true;
  const last = useRef<string | null>(null);
  const term = query.trim().slice(0, 200);
  // Avoid attaching contact details typed into search to an analytics session.
  const safe = term.length > 0 && !/@|(?:\d[\s().+-]*){7}/.test(term);
  useEffect(() => {
    const fingerprint = JSON.stringify([
      merchantId,
      term,
      page,
      count,
      resultKey,
    ]);
    if (!allowed) {
      last.current = null;
      // Recheck live storage before clearing a reference during hydration.
      if (!isAnalyticsAllowed()) searchCheckoutRef(merchantId);
      return;
    }
    if (!safe || !isAnalyticsAllowed() || last.current === fingerprint) return;
    last.current = fingerprint;
    void sendTrackedEvent({
      event_type: 'search_results',
      merchant_id: merchantId,
      search_term: term,
      results_count: count,
      custom_data: { page },
    });
  }, [allowed, safe, merchantId, term, page, count, resultKey]);

  function select(event: MouseEvent<HTMLDivElement>) {
    if (event.button !== 0 && event.button !== 1) return;
    if (!(event.target instanceof Element)) return;
    const card = event.target
      .closest('a[href]')
      ?.closest<HTMLElement>('[data-result-id]');
    if (
      !card ||
      !event.currentTarget.contains(card) ||
      !allowed ||
      !safe ||
      !isAnalyticsAllowed()
    )
      return;
    const product_id = card.dataset.resultId;
    const position = Number(card.dataset.resultPosition);
    if (!product_id || !Number.isSafeInteger(position) || position <= 0) return;
    try {
      const id = `sc_${crypto.randomUUID()}`;
      searchCheckoutRef(merchantId, id);
      void sendTrackedEvent({
        event_type: 'search_result_click',
        event_id: id,
        merchant_id: merchantId,
        search_term: term,
        results_count: count,
        product_id,
        custom_data: { position },
      });
    } catch {
      /* Navigation is independent of analytics. */
    }
  }
  return children ? (
    <div
      className="contents"
      onClickCapture={select}
      onAuxClickCapture={select}
    >
      {children}
    </div>
  ) : null;
}
