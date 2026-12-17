import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { normalizePhoneStorageUnits } from '@/app/api/chat/normalize-phone-storage-units';
import { canonicalPhoneModel as canonical } from './canonical-phone-model';
import type { ShoppingAction } from './shopping-action-schema';
import { verifiesFamilySuffix } from './verifies-family-suffix';

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
// Check identifiers and scalar provenance only. The planner owns scope,
// intent, alternatives, negation and references. Do not reconstruct prose.
export function identifiers(text: string, targets: ShoppingAction['targets']) {
  const expanded = verifiesFamilySuffix(
    targets.map((t) => canonical(t.model)),
    text,
    targets[1]?.colors
  );
  const names = matchOgabasseyPhoneModels(expanded ?? text).map(
    (item) => item.model
  );
  const tokens = words(normalizePhoneStorageUnits(text));
  const literal = ` ${tokens.join(' ').replaceAll(/\bgrey\b/gu, 'gray')} `;
  return {
    model(model: string) {
      return names.includes(model);
    },
    finish(color: string) {
      return literal.includes(
        ' ' +
          words(color)
            .join(' ')
            .replaceAll(/\bgrey\b/gu, 'gray') +
          ' '
      );
    },
    size(gb: number) {
      return (
        tokens.includes(String(gb)) ||
        tokens.includes(`${gb}gb`) ||
        (gb % 1024 === 0 &&
          (tokens.includes(`${gb / 1024}tb`) ||
            literal.includes(` ${gb / 1024} tb `)))
      );
    },
  };
}
