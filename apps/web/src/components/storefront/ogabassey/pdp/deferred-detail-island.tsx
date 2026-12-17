import { type ReactNode, Suspense } from 'react';
import type { Product } from '@/components/storefront/ogabassey/types';
import { SafeHtml } from '@/components/ui/safe-html';
import { sanitizeForSafeHtml } from '@/components/ui/sanitized-html';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { stripHtmlTags } from '@/lib/sanitize-core';
import { OgabasseyPdpDeferredDetailClient } from './deferred-detail-island.client';
import { buildOgabasseyPdpDeferredProductPayload } from './deferred-product-payload';
import { OgabasseyPdpDeferredRailsIsland } from './deferred-rails-island.client';
import { descriptionClassName, LinkedDescription } from './linked-description';

interface OgabasseyPdpDeferredDetailIslandProps {
  product: Product;
  semanticSections?: ReactNode;
  serverPrimaryDetails?: ReactNode;
  storeSlug: string;
}

function hasRenderableDescriptionContent(sanitizedDescription: string) {
  const textContent = stripHtmlTags(sanitizedDescription)
    .replace(/&(?:nbsp|#0*160|#x0*a0);/gi, ' ')
    .trim();
  const imageTags = sanitizedDescription.match(/<img\b[^>]*>/gi) ?? [];
  const hasUsableImage = imageTags.some((imageTag) => {
    return Array.from(
      imageTag.matchAll(
        /\b(?:src|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi
      )
    ).some((sourceMatch) =>
      [sourceMatch[1], sourceMatch[2], sourceMatch[3]].some((source) =>
        source?.trim()
      )
    );
  });

  return Boolean(textContent) || hasUsableImage;
}

export function OgabasseyPdpDeferredDetailIsland({
  product,
  semanticSections = null,
  serverPrimaryDetails = null,
  storeSlug,
}: OgabasseyPdpDeferredDetailIslandProps) {
  const { description, relatedProduct, tabProduct } =
    buildOgabasseyPdpDeferredProductPayload(product);
  // Sanitize the product description once on the server, inspect that exact
  // output for renderability, and pass the branded result to SafeHtml. This
  // keeps `sanitize-html` (254 KB) and its main-thread parse off the client,
  // while avoiding a second server-side parse. `description` is returned
  // out-of-band (not on `tabProduct`) so raw HTML is never serialized into the
  // client island props.
  const sanitizedDescription = sanitizeForSafeHtml(description, {
    forceLazyImages: true,
    headingLevelOffset: 1,
  });
  const originalDescription = hasRenderableDescriptionContent(
    sanitizedDescription
  ) ? (
    <SafeHtml
      sanitizedHtml={sanitizedDescription}
      className={descriptionClassName}
    />
  ) : null;

  const descriptionSlot =
    originalDescription &&
    product.merchantId === OGABASSEY_MERCHANT_ID &&
    product.slug ? (
      <Suspense fallback={originalDescription}>
        <LinkedDescription
          html={sanitizedDescription}
          product={product}
          fallback={originalDescription}
        />
      </Suspense>
    ) : (
      originalDescription
    );

  return (
    <section
      aria-label="Product details"
      className="ogabassey-pdp-details-region"
      data-ogabassey-pdp-semantics
    >
      {serverPrimaryDetails}
      {/* Deferred client island #1: tabs / ad / video (rails excluded). */}
      <OgabasseyPdpDeferredDetailClient
        descriptionSlot={descriptionSlot}
        productData={tabProduct}
        storeSlug={storeSlug}
      />
      {/*
        Server-render the semantic SEO sections (compare / price-band / guide
        internal links, trust bullets) in the static HTML, placed BETWEEN the
        tabs island and the rails island. Threading them through a client island
        instead would emit them only in the RSC payload (not crawlable by non-JS
        bots, at-risk for Googlebot). Keeping them SSR'd here keeps them
        crawlable AND lets "Buyer guides" sit above "More <brand> <category>".
      */}
      {semanticSections}
      {/* Deferred client island #2: related-product rails, loaded on scroll. */}
      <OgabasseyPdpDeferredRailsIsland product={relatedProduct} />
    </section>
  );
}
