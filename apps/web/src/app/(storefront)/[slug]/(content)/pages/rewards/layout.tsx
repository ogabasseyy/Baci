import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import CustomerAuthLayout from '@/app/(storefront)/[slug]/customer-auth-layout';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function RewardsLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return (
    <CustomerAuthLayout params={{ slug: slug.toLowerCase() }}>
      {children}
    </CustomerAuthLayout>
  );
}
