import { expect, it, vi } from 'vitest';
import {
  hasVariantInventory,
  readChatCatalogInventory,
} from './chat-catalog-inventory';

it('keeps a matrix parent out of the simple stock resolver', async () => {
  const rpc = vi.fn();
  const row = {
    id: crypto.randomUUID(),
    has_variants: false,
    variant_model: 'sku_matrix',
    images: [],
    name: 'Bottle',
    brand: null,
    category: 'Kitchen',
    price: 10,
    description: null,
    status: 'active',
    stock: null,
  };
  expect(hasVariantInventory(row)).toBe(true);
  const result = await readChatCatalogInventory({ rpc }, 'shop', [row]);
  expect(rpc).not.toHaveBeenCalled();
  expect(result).toHaveLength(1);
});
