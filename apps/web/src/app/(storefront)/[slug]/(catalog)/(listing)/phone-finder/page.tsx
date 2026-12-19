import { canonicalizeCommerceVariantAxis } from '@baci/shared/lib/commerce-variant-axis';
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
import { type Phone, parseGB, resolvePair } from './match';
export const metadata = {
  title: 'Phone finder',
  robots: { index: false, follow: false },
};
type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  params: Promise<{ slug: string }>;
};
export default function Page(props: Props) {
  return (
    <Suspense
      fallback={
        <div className="min-h-[82vh] bg-store-background" aria-busy="true" />
      }
    >
      <Catalog {...props} />
    </Suspense>
  );
}
async function Catalog({ params, searchParams }: Props) {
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
  // Keep the cached 48-product keys, with at most three reads in flight.
  const batchSize = 48;
  const windowSize = batchSize * 3;
  for (let i = 0; i < products.length; i += windowSize) {
    const batch = products.slice(i, i + windowSize);
    const reads = [];
    for (let start = 0; start < batch.length; start += batchSize) {
      reads.push(
        getPublicProductVariantsByProductIds(
          merchant.id,
          batch.slice(start, start + batchSize).map((p) => p.id)
        )
      );
    }
    const variants: Awaited<
      ReturnType<typeof getPublicProductVariantsByProductIds>
    > = {};
    for (const result of await Promise.all(reads))
      Object.assign(variants, result);
    for (const p of batch) {
      // Never advertise a parent price when condition allocation is authoritative.
      if (p.has_condition_offers === true) continue;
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
        const axes = new Map(
          Object.entries(v?.attributes ?? {}).map(
            ([axis, value]) =>
              [canonicalizeCommerceVariantAxis(axis), value] as const
          )
        );
        const storage = parseGB(axes.get('storage') ?? spec.storage_gb);
        const ram = parseGB(axes.get('ram') ?? spec.ram_gb);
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
  const { compare } = await searchParams;
  const initialPair = resolvePair(phones, compare);
  const startPicking = compare !== undefined && initialPair.length === 0;
  return (
    <Finder
      key={startPicking ? 'pick' : initialPair.map((p) => p.id).join(',')}
      startPicking={startPicking}
      phones={phones}
      initialPair={initialPair}
    />
  );
}
