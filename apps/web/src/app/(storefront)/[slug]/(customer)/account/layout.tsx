import './account-editorial.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import CustomerAuthLayout from '@/app/(storefront)/[slug]/customer-auth-layout';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function AccountLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const resolvedParams = await params;
  const slug = resolvedParams.slug.toLowerCase();
  const isOgabassey = [
    'ogabassey',
    'ogabassey.com',
    'www.ogabassey.com',
  ].includes(slug);

  return (
    <CustomerAuthLayout params={resolvedParams}>
      {isOgabassey ? (
        <div className="ogabassey-account">{children}</div>
      ) : (
        children
      )}
    </CustomerAuthLayout>
  );
}
