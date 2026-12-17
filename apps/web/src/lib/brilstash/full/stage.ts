import {
  BRILSTASH_ON_DEMAND_CAPACITY,
  BRILSTASH_PARTNER_PRICE_FLOOR,
} from '../../../config/brilstash-feed';
import { fullAttributes, fullCategories } from '../../../config/brilstash-full';
import { OGABASSEY_URL } from '../../../config/ogabassey';
import {
  type FullRow,
  fullSourceSchema,
} from '../../../schemas/brilstash-full';
import type { FullStage } from '../../../schemas/brilstash-full-stage';
import { serializeStorefrontProductPathSegment } from '../../serialize-storefront-product-path-segment';
import { evaluateStorefrontSlugSafety } from '../../storefront-slug-safety';
import {
  buildBrilStashCatalogue,
  type SellableSource,
} from '../build-catalogue';
import { digestBrilStashPayload } from '../catalogue-snapshot';
import { fingerprint } from './fingerprint';
import { readStage } from './read-stage';
import { stageDigest } from './stage-digest';

function attributes(row: FullRow) {
  return fullAttributes.flatMap((key) => {
    const v = row.attributes[key];
    return v === undefined || !String(v).trim()
      ? []
      : [[key, String(v).trim()] as const];
  });
}
function source(
  row: FullRow,
  scope: { installationId: string; merchantId: string }
): SellableSource {
  const slug = serializeStorefrontProductPathSegment(row.slug ?? '');
  const specs = attributes(row)
    .map(([key, value]) => `${key.replaceAll('_', ' ')}: ${value}`)
    .join(', ');
  const label = attributes(row)
    .filter(([key]) =>
      [
        'processor',
        'storage',
        'ram',
        'color',
        'size',
        'sim_type',
        'connectivity',
        'edition',
        'series',
        'band',
        'configuration',
        'charging_case',
        'glass',
        'touchbar',
        'keyboard',
        'warranty',
        'form_factor',
        'display_type',
        'chip_configuration',
        'bundle',
      ].includes(key)
    )
    .map(([k, v]) =>
      k === 'warranty' && !/\bwarranty\b/i.test(v) ? `${v} warranty` : v
    )
    .join(' / ');
  const name = [row.name, label, row.condition?.replaceAll('_', ' ')]
    .filter(Boolean)
    .join(' — ');
  const visible = Boolean(
    row.selectable &&
      row.name?.trim() &&
      row.slug &&
      evaluateStorefrontSlugSafety(row.slug).safe &&
      slug &&
      !/^\.{1,2}$|%2f|%5c/i.test(slug)
  );
  return {
    ...scope,
    visible,
    kind: row.kind,
    id: row.id,
    condition: row.condition,
    parentCondition: row.parentCondition ?? undefined,
    name,
    brand: row.brand ?? undefined,
    categoryId: row.category ?? '',
    currency: 'NGN',
    priceNaira: row.price ?? 0,
    inventory:
      row.onDemand && row.inventory === null && row.kind !== 'offer'
        ? { kind: 'on-demand', units: BRILSTASH_ON_DEMAND_CAPACITY }
        : { kind: 'quantity', units: row.inventory },
    productUrl: `${OGABASSEY_URL}/products/${slug}`,
    verifiedImages: row.images,
    approvedFacts: {
      specifications: specs || row.name,
      boxContents: null,
      warranty: null,
    },
  };
}

export function stageFullCatalogue(
  input: unknown,
  previous?: unknown
): FullStage {
  const { merchantId, installationId, sourceTime, pilot, pilotDigest, rows } =
    fullSourceSchema.parse(input);
  if (
    digestBrilStashPayload(pilot) !== pilotDigest ||
    pilot.some(
      (p) =>
        p.price_naira < BRILSTASH_PARTNER_PRICE_FLOOR ||
        new URL(p.product_url).origin !== OGABASSEY_URL
    )
  )
    throw Error('Pilot mismatch');
  const scope = { merchantId, installationId };
  const ids = new Map<string, string>();
  const identity = new Map<string, string>();
  const selections = new Map<string, number>();
  const sources: SellableSource[] = [];
  let belowFloor = 0;
  for (const selection of rows) {
    const row =
      selection.kind === 'variant' && selection.condition === null
        ? { ...selection, condition: selection.parentCondition }
        : selection;
    const ref = `${row.kind}:${row.id}`;
    if (ids.has(ref)) throw Error('Duplicate source');
    const externalId = `baci-${fingerprint([installationId, ref])}`;
    ids.set(ref, externalId);
    const key = fingerprint([
      row.kind,
      row.parent,
      row.condition,
      attributes(row),
    ]);
    identity.set(externalId, key);
    selections.set(key, (selections.get(key) ?? 0) + 1);
    if (row.price !== null && row.price < BRILSTASH_PARTNER_PRICE_FLOOR) {
      belowFloor++;
      continue;
    }
    sources.push(source(row, scope));
  }
  const { products: added, rejected } = buildBrilStashCatalogue(
    { ...scope, storefrontOrigin: OGABASSEY_URL },
    sources,
    ids,
    fullCategories
  );
  const products = [...pilot];
  const identities: Record<string, string> = {};
  const refs = new Map(Array.from(ids, ([k, v]) => [v, k]));
  for (const product of added) {
    const id = product.external_id;
    const key = identity.get(id);
    if (!key) throw Error('Missing identity');
    if (selections.get(key) !== 1) {
      rejected.push({
        sourceRef: refs.get(id) ?? id,
        code: 'ambiguous_selection',
      });
      continue;
    }
    identities[id] = key;
    products.push(product);
  }
  products.sort((a, b) => (a.external_id < b.external_id ? -1 : 1));
  rejected.sort((a, b) => a.sourceRef.localeCompare(b.sourceRef));
  if (
    new Set(products.map((p) => p.external_id)).size !== products.length ||
    new Set(products.map((p) => p.product_url)).size !== products.length
  )
    throw Error('Duplicate listing');
  if (previous !== undefined) {
    const prior = readStage(previous, false);
    // A freshly approved price-only change must retain the original seven
    // selections, display fields, inventory and all expanded identities.
    const priorPilot = prior.products.filter(
      (p) => !Object.hasOwn(prior.identities, p.external_id)
    );
    const prices = new Map(pilot.map((p) => [p.external_id, p.price_naira]));
    const repriced = priorPilot.map((p) => ({
      ...p,
      price_naira: prices.get(p.external_id),
    }));
    if (
      prior.installationId !== installationId ||
      digestBrilStashPayload(repriced) !== pilotDigest ||
      Date.parse(sourceTime) < Date.parse(prior.sourceTime) ||
      Object.entries(prior.identities).some(
        ([id, key]) => identities[id] !== key
      )
    )
      throw Error('Review changed scope, identity or removal before restaging');
  }
  const stage = {
    ...scope,
    sourceTime,
    pilotDigest,
    products,
    identities,
    belowFloor,
    rejected,
  };
  return { ...stage, digest: stageDigest(stage) };
}
