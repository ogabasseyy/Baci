import { Suspense } from 'react';
import { SdkClaimContent, type SdkClaimPageProps } from './sdk-claim-content';

export default function SdkClaimPage({ searchParams }: SdkClaimPageProps) {
  return (
    <Suspense fallback={null}>
      <SdkClaimContent searchParams={searchParams} />
    </Suspense>
  );
}
