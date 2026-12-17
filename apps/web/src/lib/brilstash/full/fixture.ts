import { OGABASSEY_MERCHANT_ID } from '../../../config/ogabassey';
import type { FullRow } from '../../../schemas/brilstash-full';
import { digestBrilStashPayload } from '../catalogue-snapshot';

function uuid(i: number) {
  return `ca111111-1111-4111-8111-${String(i).padStart(12, '0')}`;
}
export function fullFixture(count: number) {
  const pilot = Array.from({ length: 7 }, (_, i) => ({
    external_id: `pilot-${i}`,
    title: `Pilot ${i}`,
    product_url: `https://ogabassey.com/products/test-${i}`,
    price_naira: 300000,
    stock_quantity: 100,
    category: 'Phones',
    images: [{ url: 'https://cdn.example.org/a.jpg' }],
  }));
  const rows = Array.from(
    { length: count },
    (_, i): FullRow & { attributes: { storage: string } } => ({
      id: uuid(i + 100),
      parent: uuid(i + 50000),
      kind: 'variant',
      name: 'Sample Phone',
      brand: null,
      category: 'Smartphones',
      slug: `phone-${i}`,
      price: 250000,
      condition: 'new',
      parentCondition: 'new',
      images: ['https://cdn.example.org/a.jpg'],
      inventory: null,
      onDemand: true,
      selectable: true,
      attributes: {
        storage: '128GB',
        color: 'Midnight',
        internal: 'secret-cost',
      },
    })
  );
  return {
    merchantId: OGABASSEY_MERCHANT_ID,
    installationId: uuid(1),
    sourceTime: new Date().toISOString(),
    pilot,
    pilotDigest: digestBrilStashPayload(pilot),
    count,
    rows,
  };
}
