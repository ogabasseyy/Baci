import type { Metadata } from 'next';
export function buildGiftCardCatalogMetadata({
  canonical,
  title,
  description,
  index = true,
}: {
  canonical: string;
  title: string;
  description: string;
  index?: boolean;
}): Metadata {
  const robots = { index, follow: true };
  return {
    title: { absolute: `${title} | Ogabassey` },
    description,
    robots: { ...robots, googleBot: robots },
    alternates: { canonical },
    openGraph: {
      type: 'website',
      title,
      description,
      url: canonical,
      siteName: 'Ogabassey',
    },
  };
}
