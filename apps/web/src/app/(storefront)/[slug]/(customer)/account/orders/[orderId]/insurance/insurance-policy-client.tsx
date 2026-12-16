'use client';

import './insurance-editorial.css';

import {
  normalizeInsuranceCertificateUrl,
  normalizeInsuranceFlowUrl,
} from '@baci/shared/insurance';
import { AlertTriangle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { fetchWithCsrf } from '@/lib/api-client';
import { launchMyCoverSdkFlow } from '@/lib/insurance/mycover-sdk-launch';
import {
  resolveClaimUrl,
  resolveInspectionUrl,
  resolveInsuranceCta,
} from './claim-action-helpers';
import { InsuranceActivatableSection } from './insurance-activatable-section';
import { InsurancePolicyAlerts } from './insurance-policy-alerts';
import { InsurancePolicyDetails } from './insurance-policy-details';
import { InsurancePolicyFooterActions } from './insurance-policy-footer-actions';
import type { PolicyFetchResult } from './insurance-policy-types';

function toSafeExternalUrl(value: string | null | undefined): string | null {
  // Allowlist MyCover hosts / their S3 certificate bucket — a bare https check
  // would still render attacker-controlled links.
  return normalizeInsuranceCertificateUrl(value);
}

// Explicit locale so SSR and client render identically — `undefined` resolves
// to the runtime's locale (en-US on the server, the visitor's on the client),
// which causes a React hydration mismatch.
const POLICY_LOCALE = 'en-NG';

interface InsurancePolicyClientProps {
  initialResult: PolicyFetchResult;
}

export function InsurancePolicyClient({
  initialResult,
}: InsurancePolicyClientProps) {
  const router = useRouter();
  const [claimFallbackError, setClaimFallbackError] = useState<string | null>(
    null
  );
  const [checkingStatus, setCheckingStatus] = useState(false);
  const {
    policy,
    activatableItems = [],
    mycoverPublicKey,
    error,
  } = initialResult;

  const openHostedFlow = (url: string) => {
    // Claim/inspection links live on MyCover's hosted-FLOW hosts, which differ
    // from the certificate (S3) allowlist. resolveClaimUrl/resolveInspectionUrl
    // already validated against the flow allowlist; re-check against the SAME
    // allowlist here (not the certificate one) so legitimate links aren't
    // silently rejected.
    const safeUrl = normalizeInsuranceFlowUrl(url);
    if (!safeUrl) return;
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
  };

  const handleCompleteInspection = () => {
    if (!policy) return;
    const inspectionUrl = resolveInspectionUrl(policy);
    if (inspectionUrl) openHostedFlow(inspectionUrl);
  };

  const handleFileClaim = () => {
    setClaimFallbackError(null);

    // Prefer MyCover's official hosted claim flow when we captured the link
    // from the purchase webhook. The SDK modal below is a legacy fallback for
    // policies created before links were persisted.
    if (policy) {
      const claimUrl = resolveClaimUrl(policy);
      if (claimUrl) {
        openHostedFlow(claimUrl);
        return;
      }
    }

    const publicKey =
      mycoverPublicKey || process.env.NEXT_PUBLIC_MYCOVER_PUBLIC_KEY;
    if (!publicKey) {
      setClaimFallbackError(
        'Claims system is currently unavailable (Missing Configuration). Please contact support.'
      );
      return;
    }

    const claimProductId =
      policy?.mycoverProductId ||
      policy?.itemsInsured?.product_id ||
      process.env.NEXT_PUBLIC_MYCOVER_GADGET_PRODUCT_ID;
    if (!claimProductId) {
      setClaimFallbackError(
        'Claims system is currently unavailable (Missing Product Configuration). Please contact support.'
      );
      return;
    }

    // Initialize SDK with full policy and customer prefill
    launchMyCoverSdkFlow({
      action: 'claim',
      publicKey,
      productId: claimProductId,
      policyId: policy?.mycoverPolicyId,
      policyNumber: policy?.policyNumber,
      claimId: policy?.claimId,
      email: policy?.customer_email,
      phone: policy?.customer_phone,
      customerName: policy?.customer_name,
      callback: () => {
        router.refresh();
      },
    });
  };

  const handleCheckStatus = async () => {
    if (!policy || checkingStatus) return;
    setClaimFallbackError(null);
    setCheckingStatus(true);
    try {
      const res = await fetchWithCsrf('/api/insurance/reconcile', {
        method: 'POST',
        body: JSON.stringify({ policyId: policy.id }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errJson.error || 'Unable to check activation status.');
      }
      router.refresh();
    } catch (err) {
      setClaimFallbackError(
        err instanceof Error
          ? err.message
          : 'Unable to check activation status.'
      );
    } finally {
      setCheckingStatus(false);
    }
  };

  if (!policy && activatableItems.length > 0) {
    return (
      <div className="oga-insurance container max-w-3xl py-8 space-y-6">
        <div className="oga-insurance-heading">
          <h1 className="text-2xl font-bold tracking-tight">
            Ogabassey Assurance
          </h1>
          <p className="text-muted-foreground">
            Your order is delivered — activate protection for your device below
            to unlock coverage &amp; in-app claims.
          </p>
        </div>

        <InsuranceActivatableSection
          items={activatableItems}
          locale={POLICY_LOCALE}
          onActivated={() => router.refresh()}
        />
      </div>
    );
  }

  if (error || !policy) {
    return (
      <div className="oga-insurance oga-insurance-empty container mx-auto flex max-w-3xl flex-col items-center gap-4 px-4 py-12">
        <AlertTriangle
          aria-hidden="true"
          className="size-10 text-muted-foreground"
        />
        <h1 className="text-xl font-semibold">Policy Not Found</h1>
        <p className="text-muted-foreground text-center max-w-md">{error}</p>
        <Button onClick={() => router.back()}>Go Back</Button>
      </div>
    );
  }

  const cta = resolveInsuranceCta(policy);
  const certificateUrl = toSafeExternalUrl(policy.certificateUrl);

  return (
    <div className="oga-insurance container max-w-3xl py-8 space-y-8">
      <div className="oga-insurance-heading">
        <h1 className="text-2xl font-bold tracking-tight">
          Ogabassey Assurance
        </h1>
        <p className="text-muted-foreground">
          Device Protection • Underwritten by {policy.provider}
        </p>
      </div>

      <InsurancePolicyAlerts ctaKind={cta.kind} />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-y-0 pb-2">
          <div className="space-y-1">
            <CardTitle className="text-base font-medium">
              Policy Status
            </CardTitle>
            <CardDescription>{policy.policyNumber}</CardDescription>
          </div>
          <Badge
            variant={policy.status === 'active' ? 'default' : 'secondary'}
            className="text-sm"
          >
            {policy.status.toUpperCase()}
          </Badge>
        </CardHeader>
        <CardContent className="grid gap-4 pt-4">
          <InsurancePolicyDetails policy={policy} locale={POLICY_LOCALE} />

          {claimFallbackError && (
            <div
              role="alert"
              className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-foreground"
            >
              {claimFallbackError}
            </div>
          )}
        </CardContent>
        <InsurancePolicyFooterActions
          certificateUrl={certificateUrl}
          cta={cta}
          onCompleteInspection={handleCompleteInspection}
          onFileClaim={handleFileClaim}
          onCheckStatus={
            policy.status === 'processing' &&
            policy.source === 'customer_activation'
              ? () => void handleCheckStatus()
              : undefined
          }
          checkingStatus={checkingStatus}
        />
      </Card>

      {activatableItems.length > 0 && (
        <InsuranceActivatableSection
          heading="Remaining Items Ready to Activate"
          items={activatableItems}
          locale={POLICY_LOCALE}
          onActivated={() => router.refresh()}
        />
      )}

      <div className="oga-insurance-notes rounded-lg border p-4 bg-muted/20">
        <h2 className="font-semibold mb-2 flex items-center gap-2">
          <AlertTriangle className="size-4" /> Important Information
        </h2>
        <ul className="list-disc list-inside text-sm text-muted-foreground space-y-1">
          <li>Claims must be reported within 48 hours of the incident.</li>
          <li>
            Digital proof of purchase and ID may be required during the claim
            process.
          </li>
          <li>
            Screen damage and liquid damage are covered under this policy.
          </li>
        </ul>
      </div>
    </div>
  );
}
