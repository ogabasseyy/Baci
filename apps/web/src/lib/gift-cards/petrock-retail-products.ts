const products = [
  {
    id: '3007',
    brand: 'Amazon',
    denomination: 5,
    supplierName: 'Amazon Gift Card $5 USA',
  },
  {
    id: '3006',
    brand: 'Amazon',
    denomination: 10,
    supplierName: 'Amazon Gift Card $10 USA',
  },
  {
    id: '2376',
    brand: 'Google Play',
    denomination: 5,
    supplierName: 'Google Play Store Gift Card USA $5',
  },
  {
    id: '2379',
    brand: 'Google Play',
    denomination: 10,
    supplierName: 'Google Play Store Gift Card USA $10',
  },
  {
    id: '2067',
    brand: 'Xbox Live',
    denomination: 5,
    supplierName: 'Xbox Live USA $5',
  },
  {
    id: '2068',
    brand: 'Xbox Live',
    denomination: 10,
    supplierName: 'Xbox Live USA $10',
  },
  {
    id: '2844',
    brand: 'PlayStation Store',
    denomination: 10,
    supplierName: 'PlayStation Gift Card [PSN] USA $10',
  },
  {
    id: '3633',
    brand: 'PlayStation Store',
    denomination: 4,
    supplierName: 'PlayStation Gift Card [PSN] USA $4',
  },
] as const;

export { products as petrockRetailProducts };

export function findPetrockRetailProduct(id: string) {
  return products.find((product) => product.id === id);
}
