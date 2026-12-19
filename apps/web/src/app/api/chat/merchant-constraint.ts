import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import { catalogSearchTerms } from './fast-catalog-intent';
import { catalogMatchesModel } from './fast-catalog-model';
import { isPhoneOptionOnlyText } from './is-phone-option-only-text';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { omitPhoneOptions } from './omit-phone-options';

// Only a catalogued brand can consume a modifier as part of its name.
// A matching parent title is never proof that a particular SKU is available.
export function withoutCatalogBrand(query: string, brand: string | null) {
  if (!brand?.trim()) return query;
  const normalized = query.normalize('NFKC').toLowerCase();
  const name = brand.trim().normalize('NFKC').toLowerCase();
  const words = new Intl.Segmenter('en', { granularity: 'word' }).segment(
    normalized
  );
  for (const { index, isWordLike } of words) {
    if (!isWordLike || !normalized.startsWith(name, index)) continue;
    const end = index + name.length;
    if (end === normalized.length || words.containing(end)?.index === end)
      return `${normalized.slice(0, index)} ${normalized.slice(end)}`;
  }
  return query;
}

export function merchantConstraint(query: string) {
  const models = matchOgabasseyPhoneModels(query).map((m) => m.model);
  // A colour or capacity may belong to a child SKU, not its parent.
  // Keep a literal name as an alternative for brands containing option
  // words. The remaining constraints must be satisfied by the same offer.
  const subject = catalogSearchTerms(query, true) || query;
  const identity = omitPhoneOptions(subject).trim();
  return (item: {
    name: string;
    brand: string | null;
    category: string | null;
  }) => {
    const category = item.category?.trim() ?? '';
    const label = category.endsWith('s') ? category.slice(0, -1) : category;
    const metadata = [item.brand, category, label].filter(Boolean).join(' ');
    if (
      !catalogMatchesModel(subject, item.name, metadata) &&
      (!identity || !catalogMatchesModel(identity, item.name, metadata))
    )
      return false;
    const actual = matchOgabasseyPhoneModels(item.name);
    return models.every((model) => actual.some((m) => m.model === model));
  };
}

// Unconsumed requirements stay within the merchant catalogue. The adapter
// can prove a complete attribute pair on a single variant. It cannot turn
// an unfamiliar requirement into an unrestricted availability search.
export function remainingAttribute(remainder: string, currency: string) {
  const local = analyzeFastCatalogBudget(remainder, currency).searchText;
  const residual = catalogSearchTerms(omitPhoneOptions(local), true);
  if (!residual || isPhoneOptionOnlyText(residual)) return;
  const canonical = (value: string) =>
    value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
  const required = canonical(residual);
  return (attributes: Record<string, string>) =>
    Object.entries(attributes).some(
      ([axis, value]) => canonical(`${axis} ${value}`) === required
    );
}
