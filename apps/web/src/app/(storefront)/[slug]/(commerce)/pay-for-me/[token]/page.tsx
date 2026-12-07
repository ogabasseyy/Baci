import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { loadStorefrontPayForMeRequest } from '@/lib/payments/pay-for-me-request';
import { createClient } from '@/lib/supabase/server';
import { PayForMePageClient } from './PayForMePageClient';

export const dynamic = 'force-dynamic';

const getCachedPayForMeRequest = cache(async (slug: string, token: string) => {
  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);
  return await loadStorefrontPayForMeRequest({
    supabase,
    merchantSlug: slug,
    token,
  });
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; token: string }>;
}): Promise<Metadata> {
  const { slug, token } = await params;
  const request = await getCachedPayForMeRequest(slug, token);

  if (!request) {
    return {
      title: 'Payment Request Not Found',
      robots: { index: false, follow: false },
    };
  }

  return {
    title: `${request.requester_display_name} wants you to pay for their order | ${request.merchant.business_name}`,
    description: `Secure Pay for Me request on ${request.merchant.business_name}. Choose to pay in full or pay in installments.`,
    robots: { index: false, follow: false },
  };
}

export default async function PayForMePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; token: string }>;
  searchParams: Promise<{
    reference?: string;
    gateway?: string;
    method?: string;
  }>;
}) {
  const { slug, token } = await params;
  const query = await searchParams;
  const initialData = await getCachedPayForMeRequest(slug, token);

  if (!initialData) {
    notFound();
  }

  return (
    <PayForMePageClient
      initialData={initialData}
      initialReference={
        typeof query.reference === 'string' && query.reference.trim()
          ? query.reference.trim()
          : null
      }
      initialMethod={query.method === 'credit_direct' ? 'credit_direct' : null}
    />
  );
}
