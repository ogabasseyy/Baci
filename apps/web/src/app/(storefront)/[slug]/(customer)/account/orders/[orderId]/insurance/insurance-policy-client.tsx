'use client';

import './insurance-editorial.css';

import {
  normalizeInsuranceCertificateUrl,
  normalizeInsuranceFlowUrl,
} from '@baci/shared/insurance';
import mycoverai from '@mycoverai/mca-javascript-sdk';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AssuranceActivationDialog } from '@/app/(storefront)/[slug]/(customer)/account/assurance/assurance-activation-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import type { ActivatableAssuranceItemDto } from '@/lib/insurance/customer-insurance-data';
import {
  resolveClaimUrl,
  resolveInspectionUrl,
  resolveInsuranceCta,
} from './claim-action-helpers';
import { InsurancePolicyAlerts } from './insurance-policy-alerts';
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

function formatPolicyDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(POLICY_LOCALE, {
    day: 'numeric',
    month: 'numeric',
    timeZone: 'UTC',
    year: 'numeric',
  }).format(date);
}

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
  const [activatingItem, setActivatingItem] =
    useState<ActivatableAssuranceItemDto | null>(null);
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

    // Initialize SDK
    mycoverai({
      action: 'claim',
      pk: publicKey,
      pid: [claimProductId],
      policy_number: policy?.policyNumber, // Pass policy number if supported/required to pre-fill
      email: policy?.customer_email, // Pre-fill email
      callback: () => {
        router.refresh();
      },
    });
  };

  const activationDialog = activatingItem ? (
    <AssuranceActivationDialog
      key={activatingItem.orderItemId}
      item={activatingItem}
      open={Boolean(activatingItem)}
      onOpenChange={(open) => {
        if (!open) setActivatingItem(null);
      }}
      onActivated={() => {
        setActivatingItem(null);
        router.refresh();
      }}
    />
  ) : null;

  const renderActivatableCards = () => (
    <div className="grid gap-4">
      {activatableItems.map((item) => (
        <Card key={item.orderItemId}>
          <CardHeader>
            <CardTitle className="text-base">{item.name}</CardTitle>
            <CardDescription>
              Coverage Amount: ₦{item.price.toLocaleString(POLICY_LOCALE)}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">
              {item.imei
                ? `IMEI: ${item.imei}`
                : item.serialNumber
                  ? `S/N: ${item.serialNumber}`
                  : 'Complete your device KYC & photo to activate'}
            </span>
            <Button onClick={() => setActivatingItem(item)}>
              <ShieldCheck className="mr-2 size-4" />
              Activate Protection
            </Button>
          </CardContent>
        </Card>
      ))}
    </div>
  );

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

        {renderActivatableCards()}
        {activationDialog}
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
          <dl className="oga-insurance-facts grid grid-cols-2 gap-4">
            <div>
              <dt className="text-sm font-medium text-muted-foreground">
                Start Date
              </dt>
              <dd className="font-semibold">
                {formatPolicyDate(policy.startDate)}
              </dd>
            </div>
            <div>
              <dt className="text-sm font-medium text-muted-foreground">
                Expiry Date
              </dt>
              <dd className="font-semibold">
                {formatPolicyDate(policy.expiryDate)}
              </dd>
            </div>
            <div>
              <dt className="text-sm font-medium text-muted-foreground">
                Coverage Amount
              </dt>
              <dd className="font-semibold">
                ₦{policy.coverage.toLocaleString(POLICY_LOCALE)}
              </dd>
            </div>
            <div>
              <dt className="text-sm font-medium text-muted-foreground">
                Premium Paid
              </dt>
              <dd className="font-semibold">
                ₦{policy.premium.toLocaleString(POLICY_LOCALE)}
              </dd>
            </div>
          </dl>

          <Separator className="my-2" />

          <div>
            <div className="text-sm font-medium text-muted-foreground mb-2">
              Insured Item
            </div>
            <div className="oga-insurance-device flex flex-wrap items-center gap-2 p-3 border rounded-md bg-muted/40">
              <ShieldCheck
                className="size-5"
                style={{ color: 'var(--store-primary)' }}
              />
              <span className="font-medium">
                {policy.itemsInsured?.product_name || 'Device'}
              </span>
              {(policy.itemsInsured?.imei ||
                policy.itemsInsured?.serial_number) && (
                <span className="text-xs text-muted-foreground sm:ml-auto">
                  {policy.itemsInsured?.imei
                    ? `IMEI: ${policy.itemsInsured.imei}`
                    : `S/N: ${policy.itemsInsured?.serial_number}`}
                </span>
              )}
            </div>
          </div>

          {(policy.claimStage ||
            (policy.claimStatus && policy.claimStatus !== 'None')) && (
            <>
              <Separator className="my-2" />
              <div>
                <div className="text-sm font-medium text-muted-foreground mb-2">
                  Claim Status
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="text-sm capitalize">
                    {policy.claimStage ||
                      (policy.claimStatus ?? '').replace(/_/g, ' ')}
                  </Badge>
                </div>
                {policy.claimComment && (
                  <p className="text-sm text-muted-foreground mt-2">
                    {policy.claimComment}
                  </p>
                )}
                {policy.claimProgress && (
                  <p className="text-sm text-muted-foreground mt-2">
                    Progress: {policy.claimProgress}
                  </p>
                )}
              </div>
            </>
          )}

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
        />
      </Card>

      {activatableItems.length > 0 && (
        <div className="space-y-4">
          <h2 className="text-lg font-semibold">
            Remaining Items Ready to Activate
          </h2>
          {renderActivatableCards()}
        </div>
      )}

      {activationDialog}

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
