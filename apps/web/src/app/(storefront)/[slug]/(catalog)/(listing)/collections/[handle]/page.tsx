import '../../ogabassey-index.css';
import '../../ogabassey-discovery.css';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import {
  type CollectionPageProps,
  loadCollectionPage,
  ResolvedCollectionPage,
} from './collection-page-runtime';

export async function generateMetadata({
  params,
}: CollectionPageProps): Promise<Metadata> {
  const { boundary } = await loadCollectionPage(params);
  return {
    title: boundary.title,
    alternates: { canonical: boundary.canonicalUrl },
  };
}

export default function CollectionPage(props: CollectionPageProps) {
  return (
    <Suspense fallback={<main role="status">Loading storefront…</main>}>
      <ResolvedCollectionPage {...props} />
    </Suspense>
  );
}
