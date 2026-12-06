import type { ReactNode } from 'react';
import { JsonLd } from '@/components/seo/json-ld';
import { resolveExperienceBoundary } from '@/lib/experience/route-data-revision';
import { getExperienceStorefrontRuntime } from '@/lib/experience/storefront-runtime';
import { ExperienceSemanticFallback } from './ExperienceSemanticFallback';
import { ExperienceBoundaryEntry } from './experience-boundary-entry';

export async function ExperienceServerBoundary({
  merchant,
  path,
  fallback,
}: {
  merchant: { id: string; slug?: string | null };
  path: string;
  fallback: ReactNode;
}) {
  const runtime = getExperienceStorefrontRuntime();
  if (!runtime) return fallback;
  const data = await resolveExperienceBoundary(merchant, path);
  if (!data) return fallback;
  const snapshot = await runtime.snapshot?.(merchant, data);
  const product =
    data.bootstrap.route.routeId === 'product'
      ? data.bootstrap.catalog.products.find((p) => p.canonicalPath === path)
      : undefined;
  const semanticFallback = snapshot ? (
    <ExperienceSemanticFallback
      snapshot={{
        revision: snapshot.key.catalog ?? 'non-catalog',
        path: snapshot.key.path,
        nodes: snapshot.nodes,
      }}
      currentRevision={data.bootstrap.catalog.revision}
      canonicalBase={data.launch.canonicalBase}
    />
  ) : null;

  return (
    <>
      {product && (
        <JsonLd
          data={{
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: product.name,
            url: data.canonicalUrl,
            offers: {
              '@type': 'Offer',
              price: product.price,
              priceCurrency: product.currency,
              availability:
                product.available === false
                  ? 'https://schema.org/OutOfStock'
                  : 'https://schema.org/InStock',
            },
          }}
        />
      )}
      <ExperienceBoundaryEntry
        bootstrap={data.bootstrap}
        canonicalBase={data.launch.canonicalBase}
        data={data}
        merchantId={merchant.id}
        semanticFallback={semanticFallback}
        title={data.title}
      />
    </>
  );
}
