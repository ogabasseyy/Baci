import {
  getMyCoverGadgetProductId,
  getMyCoverLaptopProductId,
  getMyCoverPublicKey,
} from '@/env';
import { MYCOVER_PRODUCTS } from '@/lib/mycover';
import { SdkClaimClient } from './sdk-claim-client';

export interface SdkClaimPageProps {
  searchParams: Promise<{
    pid?: string;
    policyNumber?: string;
    email?: string;
  }>;
}

export function resolveAllowedProductId(
  rawPid: string | undefined
): string | null {
  const trimmed = rawPid?.trim();
  if (!trimmed) {
    return getMyCoverGadgetProductId();
  }

  const allowedProductIds = new Set(
    [
      getMyCoverGadgetProductId(),
      getMyCoverLaptopProductId(),
      ...Object.keys(MYCOVER_PRODUCTS),
    ]
      .map((id) => id.trim())
      .filter(Boolean)
  );

  return allowedProductIds.has(trimmed) ? trimmed : null;
}

export async function SdkClaimContent({ searchParams }: SdkClaimPageProps) {
  const params = await searchParams;
  const publicKey = getMyCoverPublicKey() ?? null;
  const productId = resolveAllowedProductId(params.pid);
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
