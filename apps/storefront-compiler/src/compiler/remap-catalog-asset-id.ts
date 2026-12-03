import { sha256Hex } from './manifest-source-digest';

export function remapReservedCatalogAssetId(
  assetId: string,
  occupiedIds: ReadonlySet<string>
): string {
  if (!assetId.startsWith('catalog-product-')) return assetId;
  const base = `m-catprod-${sha256Hex([assetId]).slice(0, 16)}`;
  let candidate = base;
  let suffix = 2;
  while (occupiedIds.has(candidate)) {
    candidate = `${base}-${suffix++}`;
  }
  return candidate;
}
