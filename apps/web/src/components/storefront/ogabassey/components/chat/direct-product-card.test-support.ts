export const id = 'ba315cea-8ef7-46af-91c3-68e82a285d00';
export const phone = {
  brand: 'Apple',
  category: 'Phones',
  description: null,
  hasVariants: true,
  variantModel: 'sku_matrix',
  id,
  slug: 'iphone-11',
  name: 'iPhone 11',
  imageUrl: null,
  manageStock: true,
  stock: null,
  price: 10,
};
export const red = {
  id: 'ba315cea-8ef7-46af-91c3-68e82a285d01',
  price: 250000,
  availability: 'in_stock',
  condition: 'used',
  attributes: { storage: '256 GB', color: 'Red' },
  image: 'https://cdn.example/red',
  stock: 3,
  managed: true,
};
export const yellow = {
  ...red,
  id: 'ba315cea-8ef7-46af-91c3-68e82a285d02',
  attributes: { ...red.attributes, color: 'Yellow' },
  price: 306818.19,
  image: 'https://cdn.example/yellow',
};
