import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { getEligibleAdvertisedVariants } from '@/lib/advertised-phone-price-projection';
import {
  getCachedCategoryPageData,
  getPublicProductVariantsByProductIds,
  getRequestScopedMerchant,
} from '@/lib/cached-data';
import { readPublicListingProductRows } from '@/lib/read-public-listing-product-rows';
import { resolveAdvertisedVariantImage } from '@/lib/resolve-advertised-variant-image';
import { resolvePublicProductOption } from '@/lib/resolve-public-product-option';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';
import Finder from './finder';
import { type Phone, parseGB } from './match';
export const metadata = {
  title: 'Phone finder',
  robots: { index: false, follow: false },
};
type Props = { params: Promise<{ slug: string }> };
export default function Page({ params }: Props) {
  return (
    <Suspense fallback={<p className="p-12 text-center">Finding phones…</p>}>
      <Catalog params={params} />
    </Suspense>
  );
}
async function Catalog({ params }: Props) {
  const { slug } = await params;
  if (!isValidMerchantIdentifier(slug)) notFound();
  const merchant = await getRequestScopedMerchant(slug);
  if (merchant?.slug !== 'ogabassey' || isStorefrontUnpublished(merchant))
    notFound();
  const prefix = isDomainIdentifier(slug) ? '' : `/${merchant.slug}`;
  const data = await getCachedCategoryPageData(
    merchant.id,
    'smartphones',
    merchant.slug
  );
  const products = readPublicListingProductRows(data.products);
  const phones: Phone[] = [];
  for (let i = 0; i < products.length; i += 48) {
    const batch = products.slice(i, i + 48);
    const variants = await getPublicProductVariantsByProductIds(
      merchant.id,
      batch.map((p) => p.id)
    );
    for (const p of batch) {
      if (typeof p.slug !== 'string' || !p.name) continue;
      const raw = variants[p.id] ?? [];
      const { parent, eligible } = getEligibleAdvertisedVariants(
        p,
        raw,
        merchant.id
      );
      const spec =
        (Array.isArray(p.product_key_specs)
          ? p.product_key_specs[0]
          : p.product_key_specs) ?? {};
      const cover = Array.isArray(p.images) ? p.images[0] : null;
      const seen = new Set<string>();
      for (const v of eligible.length
        ? eligible
        : p.has_variants || raw.length
          ? []
          : [undefined]) {
        const o = resolvePublicProductOption(parent, { variant: v });
        const price = Number(o.price);
        if (!(price > 0) || !Number.isFinite(price) || !o.purchasable) continue;
        const attr = v?.attributes ?? {};
        const storage = parseGB(
          attr.storage ?? attr.Storage ?? spec.storage_gb
        );
        const ram = parseGB(attr.ram ?? attr.RAM ?? spec.ram_gb);
        const condition = String(o.condition ?? p.condition ?? 'unknown');
        const key = [storage, ram, price, condition].join('/');
        if (seen.has(key)) continue;
        seen.add(key);
        const image =
          resolveAdvertisedVariantImage(v) ??
          (typeof cover === 'string' ? cover : cover?.url);
        phones.push({
          id: v?.id ?? p.id,
          model: p.slug,
          name: p.name,
          price,
          condition,
          ram,
          storage,
          image:
            typeof image === 'string' && image.startsWith('https://')
              ? image
              : '',
          href:
            prefix +
            '/smartphones/' +
            p.slug +
            (v ? `?variantId=${encodeURIComponent(v.id)}` : ''),
          battery: Number(spec.battery_mah) || 0,
          refresh: Number(spec.refresh_rate_hz) || 0,
          charging: Number(spec.charging_watt) || 0,
          camera: Number(spec.main_camera_mp) || 0,
          network:
            spec.has_5g === true || /\b5G\b/i.test(p.name)
              ? '5G'
              : spec.has_5g === false || /\b4G\b/i.test(p.name)
                ? '4G'
                : '',
          chip: spec.chipset || '',
          screen: spec.display_type || '',
        });
      }
    }
  }
  return <Finder phones={phones} />;
}
