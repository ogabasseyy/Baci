import { cacheLife, cacheTag } from 'next/cache';
import {
  type StoreProductDeviceSuggestion,
  toStoreProductSuggestion,
} from '@/components/storefront/repair-booking-wizard/repair-device-suggestions';
import { getPublicSupabaseClient } from '@/lib/cached-data';
import { getPrimaryProductImage } from '@/lib/product-image';

export type StoreRepairProduct = StoreProductDeviceSuggestion & {
  brand: string;
};
const COLUMNS =
  'id, name, brand, category, images, product_categories(categories(name))';
const PAGE_SIZE = 200;
const MAX_PAGES = 25;

interface ProductRow {
  id: string;
  name: string;
  brand: string | null;
  category: string | null;
  images: Array<string | { url?: string | null }> | null;
  product_categories: Array<{ categories: { name: string } | null }> | null;
}
function projectProduct(row: ProductRow): StoreRepairProduct | null {
  const suggestion = toStoreProductSuggestion({
    ...row,
    image: getPrimaryProductImage(row.images ?? []),
    category_names: (row.product_categories ?? []).flatMap(({ categories }) =>
      categories ? [categories.name] : []
    ),
  });
  return suggestion
    ? { ...suggestion, brand: row.brand?.trim() || 'Other devices' }
    : null;
}

export async function loadStoreRepairProducts(
  merchantId: string
): Promise<StoreRepairProduct[]> {
  const client = getPublicSupabaseClient();
  const devices: StoreRepairProduct[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data, error } = await client
      .from('products')
      .select(COLUMNS)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .order('id', { ascending: true })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (error) throw error;
    const rows = (data ?? []) as unknown as ProductRow[];
    for (const row of rows) {
      const device = projectProduct(row);
      if (device) devices.push(device);
    }
    if (rows.length < PAGE_SIZE) return devices;
  }
  throw new Error('Repair product catalogue exceeds pagination limit');
}

export async function getStoreRepairProducts(
  merchantId: string
): Promise<StoreRepairProduct[]> {
  'use cache';
  cacheLife('products');
  cacheTag('products', `products-${merchantId}`);
  return await loadStoreRepairProducts(merchantId);
}

export async function getStoreRepairProduct(
  merchantId: string,
  productId: string
): Promise<StoreRepairProduct | null> {
  const { data, error } = await getPublicSupabaseClient()
    .from('products')
    .select(COLUMNS)
    .eq('merchant_id', merchantId)
    .eq('status', 'active')
    .eq('id', productId)
    .maybeSingle();
  if (error) throw error;
  return data ? projectProduct(data as unknown as ProductRow) : null;
}
