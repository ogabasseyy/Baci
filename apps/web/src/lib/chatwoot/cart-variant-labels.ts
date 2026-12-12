import 'server-only';

import type { CartSnapshot } from '@baci/shared/cart';
import { createAnonClient } from '@/lib/supabase/anon';
import { projectAttributes } from './product-card-project-attributes';
import { withChatDeadline } from './with-chat-deadline';

// Label enrichment runs before every inline action, including cart removal.
const LABEL_BUDGET_MS = 1000;

function publicLabel(attributes: unknown) {
  const values = projectAttributes(attributes);
  if (!values) return '';
  // Only public shopping dimensions belong in the widget. Never forward
  // arbitrary cart options, private catalog fields or the variant identifier.
  return ['storage', 'capacity', 'ram', 'color', 'size']
    .flatMap((axis) => {
      const value = values[axis];
      return value ? [axis === 'ram' ? `${value} RAM` : value] : [];
    })
    .join(' / ');
}

export async function loadChatwootLineLabels(
  cart: CartSnapshot
): Promise<Record<string, string>> {
  const ids = [
    ...new Set(
      cart.lines.flatMap(({ item }) => (item.variantId ? [item.variantId] : []))
    ),
  ];
  if (!ids.length || cart.lines.length > 20) return {};
  const controller = new AbortController();
  try {
    const lookup = createAnonClient()
      .rpc('get_storefront_product_variants', {
        p_product_ids: [
          ...new Set(cart.lines.map(({ item }) => item.productId)),
        ],
      })
      .select('id, product_id, attributes')
      .abortSignal(controller.signal)
      .in('id', ids);
    const result = await withChatDeadline(
      Promise.resolve(lookup),
      LABEL_BUDGET_MS,
      null
    );
    if (!result) return {};
    const { data, error } = result;
    if (error || !Array.isArray(data)) return {};
    const labels: Record<string, string> = {};
    for (const line of cart.lines) {
      if (!line.item.variantId) continue;
      const variant = data.find(
        (row) =>
          row?.id === line.item.variantId &&
          row.product_id === line.item.productId
      );
      const label = publicLabel(variant?.attributes);
      if (label && label.length <= 90) labels[line.id] = label;
    }
    return labels;
  } catch {
    // A missing public display label must not prevent removal of an old line.
    return {};
  } finally {
    controller.abort();
  }
}
