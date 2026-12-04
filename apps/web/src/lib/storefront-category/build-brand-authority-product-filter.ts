const BRAND_FILTER_METACHARACTERS = /[,().:"\\%_*]/;

export function buildBrandAuthorityProductFilter(
  brandValues: readonly string[]
): { parentFilter: string; singleBrand: string | null } {
  const brands = brandValues.map((brand) => {
    const value = brand.trim();
    if (!value || BRAND_FILTER_METACHARACTERS.test(value)) {
      throw new Error('Invalid brand authority filter');
    }
    return value;
  });
  if (brands.length === 0) {
    throw new Error('Invalid brand authority filter');
  }
  if (brands.length === 1) {
    return {
      parentFilter: 'is_parent.eq.true,parent_product_id.is.null',
      singleBrand: brands[0],
    };
  }

  return {
    parentFilter: brands
      .flatMap((brand) => [
        `and(is_parent.eq.true,brand.ilike.${brand})`,
        `and(parent_product_id.is.null,brand.ilike.${brand})`,
      ])
      .join(','),
    singleBrand: null,
  };
}
