import type { Metadata } from 'next';
import { Suspense } from 'react';
import { WishListContent } from './wishlist-content';

export const metadata: Metadata = {
  title: 'Your Wish List',
  description: 'View and manage your saved items.',
  robots: { index: false, follow: false },
};

export default function WishListPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  return (
    <Suspense fallback={null}>
      <WishListContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
