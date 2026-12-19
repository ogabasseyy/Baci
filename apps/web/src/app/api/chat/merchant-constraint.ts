import { isCatalogueSelection } from '@/lib/ekaette-shopping/catalogue-operands';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import { catalogSearchTerms } from './fast-catalog-intent';
import {
  catalogConnectivity,
  hasAccessorySignal,
  hasCatalogProductCue,
  resolveCatalogCategory,
} from './fast-catalog-language';
import { catalogMatchesModel } from './fast-catalog-model';
import { fillMissingOptions } from './fill-ogabassey-phone-options';
import { availabilityRemainder } from './get-phone-option-attachment';
import { isPhoneOptionOnlyText } from './is-phone-option-only-text';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { listingFamily } from './merchant-offer';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { omitPhoneOptions } from './omit-phone-options';

// Only a catalogued identity can consume a modifier as part of its name.
// A matching parent title is never proof that a particular SKU is available.
function withoutCatalogIdentity(query: string, brand: string | null) {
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

export function merchantOptions(
  query: string,
  item: { brand: string | null; name: string }
) {
  const options = parsePhoneOptions(withoutCatalogIdentity(query, item.brand));
  if (item.brand?.trim() || !options.conditions.length) return options;
  // Without brand metadata an exact title can own a condition word.
  // Keep any separately requested condition and all other SKU dimensions.
  return {
    ...options,
    conditions: parsePhoneOptions(withoutCatalogIdentity(query, item.name))
      .conditions,
  };
}

const canonical = (value: string) =>
  value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');

// A merchant defines the axes, units and values on each SKU. Consume
// only complete axis/value pairs attested by this particular offer.
// The remaining operand must still identify its parent product.
function withoutVerifiedAttributes(
  input: string,
  attributes: Record<string, string>,
  parent?: string
) {
  // Bind the verified title before consuming any axis. Its words may also
  // be SKU labels. Keep both sides separate so a pair cannot span a title.
  const original = ` ${canonical(input)} `;
  const title = parent && canonical(parent);
  const index = title ? original.indexOf(` ${title} `) : -1;
  const parts =
    index >= 0 && title
      ? [original.slice(0, index + 1), original.slice(index + 1 + title.length)]
      : [original];
  for (const [axis, value] of Object.entries(attributes)) {
    if (!axis.trim() || !value.trim()) continue;
    const label = canonical(axis);
    const aliases =
      label === 'colour' || label === 'color' ? ['colour', 'color'] : [label];
    for (const name of aliases) {
      const key = ` ${name} `;
      const pair = `${key}${canonical(value)} `;
      for (const [i, part] of parts.entries()) {
        const rest = part.replace(pair, ' ');
        if (rest.includes(key)) return null;
        parts[i] = rest;
      }
    }
  }
  return parts.join(title ?? '').trim();
}

// A parent index need not contain its SKUs' attributes. Try a bounded
// set of title prefixes. Neither axis labels nor values have a fixed width.
// Only the original operand can validate an offer.
export function parentSearchTerms(query: string) {
  const full = catalogSearchTerms(query, true);
  const base = omitPhoneOptions(full).replace(/\s+/gu, ' ').trim();
  const terms = new Set<string>();
  const add = (term: string) => {
    if (terms.size < 3 && term !== query && /[\p{N}\p{L}]/u.test(term))
      terms.add(term);
  };
  const words = (base || full).split(' ');
  add(base);
  add(full);
  // Rank the most specific possible parent first. Include the next
  // boundary and a short title for multiple axes. The search budget
  // remains three calls regardless of the length of the shopper's text.
  const longest = words.length - 2;
  for (const count of [longest, longest - 1, 2, 1]) {
    if (count > 0 && count <= longest) add(words.slice(0, count).join(' '));
  }
  return [...terms];
}

export function merchantConstraint(query: string) {
  // Compatibility with a device is not evidence of being the device.
  // Use the same catalogue classification for the request and its offers.
  // A model used in the name of a different article only constrains
  // compatibility. The full article still has to match the offer below.
  const device = hasCatalogProductCue(query) && !hasAccessorySignal(query);
  const models = matchOgabasseyPhoneModels(query).map((m) => m.model);
  const compoundTitle = models.length > 0 && !isCatalogueSelection(query, true);
  // A colour or capacity may belong to a child SKU, not its parent.
  // Keep a literal name as an alternative for brands containing option
  // words. The remaining constraints must be satisfied by the same offer.
  // Discovery may drop words to retrieve candidates. A product identifier
  // can contain those same words, so verification owns the full operand.
  // Connectivity is verified against the same SKU as every other option.
  const subject = catalogConnectivity(query).operand.trim();

  return (
    item: {
      name: string;
      brand: string | null;
      category: string | null;
    },
    attributes?: Record<string, string>
  ) => {
    // A compound article still has to satisfy the full query below.
    // Listing descriptors are evidence, never extra query requirements.
    const offered = listingFamily(item);
    if (
      device &&
      (offered === 'accessories' || offered === 'earbuds') &&
      !compoundTitle
    )
      return false;
    const operand = attributes
      ? withoutVerifiedAttributes(subject, attributes, item.name)
      : subject;
    if (!operand) return false;
    // A verified size or colour may leave a trailing preposition. Only
    // consume its attachment at the end, never inside a product identity.
    const reduced = omitPhoneOptions(operand).trim();
    const suffix = reduced.lastIndexOf(' ');
    const identity =
      suffix > 0 &&
      canonical(reduced) !== canonical(query) &&
      !availabilityRemainder(reduced.slice(suffix))
        ? reduced.slice(0, suffix)
        : reduced;
    const category = item.category?.trim() ?? '';
    const label = category.endsWith('s') ? category.slice(0, -1) : category;
    const family = resolveCatalogCategory(category, [
      { slug: 'phones' },
      { slug: 'tablets' },
      { slug: 'laptops' },
    ])?.slug;
    const metadata = [item.brand, category, label, family, family?.slice(0, -1)]
      .filter(Boolean)
      .join(' ');
    if (
      !catalogMatchesModel(operand, item.name, metadata) &&
      (!identity || !catalogMatchesModel(identity, item.name, metadata))
    )
      return false;
    const actual = matchOgabasseyPhoneModels(item.name);
    return models.every((model) => actual.some((m) => m.model === model));
  };
}

// Resolve a refinement as one set of constraints. A merchant-defined
// axis is itself an attachment point for colour, capacity and condition.
// Only a SKU proving every residual attribute can use those options.
export function merchantRefinements(
  remainder: string,
  currency: string,
  hasSubject: boolean
) {
  const checks: ((attrs: Record<string, string>) => boolean)[] = [];
  let options = parsePhoneOptions('', true);
  const sentences = new Intl.Segmenter('en', {
    granularity: 'sentence',
  }).segment(remainder);
  for (const { segment, index } of sentences) {
    const local = analyzeFastCatalogBudget(segment, currency).searchText;
    const residual = catalogSearchTerms(omitPhoneOptions(local), true);
    const merchantAxis =
      hasSubject && !!residual && !isPhoneOptionOnlyText(residual);
    if (merchantAxis) {
      // A labelled option is a pair. Consume the complete merchant value
      // before removing independent, typed colour or storage selections.
      const complete = catalogSearchTerms(local, true);
      checks.push((attributes) => {
        const remaining = withoutVerifiedAttributes(complete, attributes);
        return remaining !== null && !omitPhoneOptions(remaining).trim();
      });
    }
    const operand = hasSubject && !index ? `it ${local}` : local;
    options = fillMissingOptions(
      parsePhoneOptions(operand, !merchantAxis),
      options
    );
  }
  return {
    options,
    matchesAttributes: checks.length
      ? (attrs: Record<string, string>) => checks.every((check) => check(attrs))
      : undefined,
  };
}
