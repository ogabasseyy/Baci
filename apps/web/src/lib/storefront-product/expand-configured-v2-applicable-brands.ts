import { getContextBrandKeys } from '@/lib/storefront-content/get-context-brand-keys';
import { isNonBrandPlaceholderKey } from '@/schemas/blog-guide-metadata';
export function expandConfiguredV2ApplicableBrands(
  applicableBrands: readonly string[] | null | undefined,
  brandAliases: Record<string, readonly string[]>
): string[] | null | undefined {
  if (!applicableBrands || applicableBrands.length === 0) {
    return applicableBrands ? [...applicableBrands] : applicableBrands;
  }
  if (applicableBrands.some(isNonBrandPlaceholderKey)) {
    return [...applicableBrands];
  }

  return Array.from(
    new Set(
      applicableBrands.flatMap((brand) => [
        brand,
        ...getContextBrandKeys([brand], [], brandAliases),
      ])
    )
  );
}
