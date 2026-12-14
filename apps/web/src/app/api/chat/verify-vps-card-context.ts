import type { z } from 'zod';
import type { vpsCardReference } from '@/schemas/ogabassey-vps-card-reference';
import { ogabasseyVpsCard } from './ogabassey-vps-card';

type Hint = z.infer<typeof vpsCardReference>;

export async function verifyVpsCardContext(
  merchantId: string,
  groups: Hint[][],
  signal?: AbortSignal
) {
  const key = (hint: Hint) =>
    JSON.stringify([hint.slug, hint.id, hint.variantId]);
  // Retain complete comparisons, newest first, within the lookup budget.
  const hints = new Map<string, Hint>();
  const kept: Hint[][] = [];
  for (const group of groups.toReversed()) {
    const additions = new Map(group.map((hint) => [key(hint), hint] as const));
    for (const id of hints.keys()) additions.delete(id);
    if (hints.size + additions.size > 6) break;
    for (const [id, hint] of additions) hints.set(id, hint);
    kept.unshift(group);
  }
  const verified = new Set<string>();
  await Promise.all(
    [...hints].map(async ([id, hint]) => {
      const p = await ogabasseyVpsCard(
        merchantId,
        { ...hint, price: null },
        'history',
        signal
      ).catch(() => null);
      if (
        p?.id === hint.id &&
        (p.selection?.variant_id ?? null) === hint.variantId
      )
        verified.add(id);
    })
  );
  const valid = (group: Hint[]) =>
    group.every((hint) => verified.has(key(hint)));
  // Never promote a different product into the current focus.
  const latest = groups.at(-1);
  if (latest && !valid(latest)) return null;
  return kept
    .filter(valid)
    .map((group) => group.map(({ id, variantId }) => ({ id, variantId })));
}
