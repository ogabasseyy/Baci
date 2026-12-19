import { normalizeCatalogModelPunctuation } from '@/app/api/chat/fast-catalog-language';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { normalizePhoneStorageUnits } from '@/app/api/chat/normalize-phone-storage-units';
import { NUMERIC_FEATURE_TOKEN } from '@/app/api/chat/ogabassey-catalog-agent-grounding-tokens';
import { readFastCatalogCurrencySuffix } from '@/app/api/chat/read-fast-catalog-currency-suffix';
import { readFastCatalogCurrencyToken } from '@/app/api/chat/read-fast-catalog-currency-token';
import type { ShoppingAction } from '@/schemas/ekaette-shopping-action';
import { canonicalPhoneModel as canonical } from './canonical-phone-model';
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
  const normalized = normalizeCatalogModelPunctuation(expanded ?? text);
  const models = matchOgabasseyPhoneModels(normalized);
  const names = models.map((item) => item.model);
  // Exclude model spans before interpreting scalar units. Keep decimal
  // points and grouping separators inside monetary amounts intact.
  let rest = normalized;
  for (const { start, end } of models.toReversed())
    rest = `${rest.slice(0, start)} ${rest.slice(end)}`;
  const scalars = normalizePhoneStorageUnits(rest)
    .replace(/(\d\s*[gt]b)[-‐‑–](?=\p{L})/giu, '$1 ')
    .replace(/(\d)-(?=[gt]b\b)/giu, '$1')
    .split(/[\s/]+/u)
    .map((word) => word.replace(/^[,!?;:(]+|[.,;!?:)]+$/gu, ''));
  const capacities = new Set<number>();
  for (const [i, token] of scalars.entries()) {
    const next = scalars[i + 1]?.toLowerCase() ?? '';
    const scalar = /^(\d+)(gb|tb)?$/u.exec(token.toLowerCase());
    if (!scalar) continue;
    const unit = scalar[2] ?? next;
    const prefix = readFastCatalogCurrencyToken(scalars[i - 1] ?? '', true);
    if (unit === 'gb' || unit === 'tb') {
      capacities.add(Number(scalar[1]) * (unit === 'tb' ? 1024 : 1));
    } else if (
      (!prefix || prefix.ambiguous) &&
      !readFastCatalogCurrencySuffix(
        scalars.slice(i + 1, i + 6).join(' ')
      ).tokens.some((qualifier) => !qualifier.ambiguous) &&
      !/^(?:k|m|million|thousand)$/u.test(next) &&
      (/^\d/u.test(next) || !NUMERIC_FEATURE_TOKEN.test(token + next))
    ) {
      capacities.add(Number(token));
    }
  }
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
      return capacities.has(gb);
    },
  };
}
