import { Suspense } from 'react';
import { getMyCoverGadgetProductId, getMyCoverPublicKey } from '@/env';
import { SdkClaimClient } from './sdk-claim-client';

interface SdkClaimPageProps {
  searchParams: Promise<{
    pid?: string;
    policyNumber?: string;
    email?: string;
  }>;
}

async function SdkClaimContent({ searchParams }: SdkClaimPageProps) {
  const params = await searchParams;
  const publicKey = getMyCoverPublicKey() ?? null;
  const productId = params.pid?.trim() || getMyCoverGadgetProductId();
  const policyNumber = params.policyNumber?.trim() || null;
  const email = params.email?.trim() || null;

  return (
    <SdkClaimClient
      publicKey={publicKey}
      productId={productId}
      policyNumber={policyNumber}
      email={email}
    />
  );
}

export default function SdkClaimPage({ searchParams }: SdkClaimPageProps) {
  return (
    <Suspense fallback={null}>
      <SdkClaimContent searchParams={searchParams} />
    </Suspense>
  );
}
