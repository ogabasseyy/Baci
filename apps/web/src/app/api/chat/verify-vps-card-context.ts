import type { z } from 'zod';
import type { vpsCardReference } from '@/schemas/ogabassey-vps-card-reference';
import { ogabasseyVpsCard } from './ogabassey-vps-card';

type Hint = z.infer<typeof vpsCardReference>;

export async function verifyVpsCardContext(
  merchantId: string,
  groups: Hint[][]
) {
  const key = (hint: Hint) =>
    JSON.stringify([hint.slug, hint.id, hint.variantId]);
  const hints = new Map(groups.flat().map((hint) => [key(hint), hint]));
  if (hints.size > 6) return null;
  const verified = await Promise.all(
    [...hints.values()].map(async (hint) => {
      const p = await ogabasseyVpsCard(
        merchantId,
        { ...hint, price: null },
        'history'
      );
      return (
        p?.id === hint.id &&
        (p.selection?.variant_id ?? null) === hint.variantId
      );
    })
  );
  if (!verified.every(Boolean)) return null;
  return groups.map((group) =>
    group.map(({ id, variantId }) => ({ id, variantId }))
  );
}
