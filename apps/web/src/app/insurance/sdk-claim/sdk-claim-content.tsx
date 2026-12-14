import { getMyCoverPublicKey } from '@/lib/insurance/config';
import { verifySdkClaimToken } from '@/lib/insurance/sdk-claim-token';
import { SdkClaimClient } from './sdk-claim-client';

export interface SdkClaimPageProps {
  searchParams: Promise<{
    token?: string;
  }>;
}

export async function SdkClaimContent({ searchParams }: SdkClaimPageProps) {
  const params = await searchParams;
  const publicKey = getMyCoverPublicKey() ?? null;
  const verified = verifySdkClaimToken(params.token);

  return (
    <SdkClaimClient
      publicKey={publicKey}
      productId={verified?.productId ?? null}
      policyNumber={verified?.policyNumber ?? null}
      email={verified?.email ?? null}
    />
  );
}
