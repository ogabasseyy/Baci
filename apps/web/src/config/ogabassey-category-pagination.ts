// A one-segment storefront path can also be a static page (blog, gift-cards,
// etc.). Only route known paginated catalog listings through the second shell.
const paginatedCategories = new Set([
  'accessories',
  'gaming',
  'wearables',
  'laptops',
  'playstation-4',
  'smartphones',
  'playstation-5',
  'nintendo-switch',
  'gaming-laptops',
  'cameras',
  'nintendo-switch-2',
  'tablets',
  'audio',
  'desktops',
  'smartwatches',
  'earbuds',
  'printers',
]);

export function isPaginatedCategory(category: string) {
  return paginatedCategories.has(category);
}

// The custom-domain rewrite has already added the merchant identifier.
// Preserve the original query, including filters, for the metadata resolver.
export const categoryPaginationRewrite = {
  source: `/:slug(ogabassey[.]com|ogabassey)/:category(${[...paginatedCategories].join('|')})`,
  has: [
    { type: 'query' as const, key: 'page', value: '0*(?:[2-9]|[1-9][0-9]+)' },
  ],
  destination: '/:slug/:category/catalog/pages',
};
