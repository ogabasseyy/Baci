'use client';

import {
  getAssuranceExpiringDaysRemaining,
  getInsurancePolicyStateLabel,
  normalizeInsuranceCertificateUrl,
  normalizeInsuranceFlowUrl,
  resolveInsurancePolicyState,
} from '@baci/shared/insurance';
import {
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import type {
  ActivatableAssuranceItemDto,
  CustomerInsurancePolicyDto,
} from '@/lib/insurance/customer-insurance-data';
import { asRoute } from '@/lib/routes';

export function getDeviceTitle(policy: CustomerInsurancePolicyDto): string {
  const items = policy.itemsInsured;
  if (items && typeof items === 'object' && !Array.isArray(items)) {
    const name = (items as Record<string, unknown>).product_name;
    if (typeof name === 'string' && name.trim()) return name.trim();
  }
  if (Array.isArray(items) && items.length > 0) {
    const first = items[0] as Record<string, unknown>;
    const label = first?.description || first?.product_name;
    if (typeof label === 'string' && label.trim()) return label.trim();
  }
  return 'Insured Device';
}

export function getDeviceIdentifier(
  policy: CustomerInsurancePolicyDto
): string | null {
  const items = policy.itemsInsured;
  if (items && typeof items === 'object' && !Array.isArray(items)) {
    const rec = items as Record<string, unknown>;
    if (typeof rec.imei === 'string' && rec.imei.trim()) {
      return `IMEI: ${rec.imei.trim()}`;
    }
    if (typeof rec.serial_number === 'string' && rec.serial_number.trim()) {
      return `S/N: ${rec.serial_number.trim()}`;
    }
  }
  return null;
}

interface AssurancePolicyCardProps {
  policy: CustomerInsurancePolicyDto;
  getHref: (path: string) => string;
  onOpenClaim: (policy: CustomerInsurancePolicyDto) => void;
  onCheckStatus?: (policy: CustomerInsurancePolicyDto) => void;
  checkingStatus?: boolean;
}

export function AssurancePolicyCard({
  policy,
  getHref,
  onOpenClaim,
  onCheckStatus,
  checkingStatus = false,
}: AssurancePolicyCardProps) {
  const state = resolveInsurancePolicyState({
    hasPolicy: true,
    policyStatus: policy.status,
    policyExpiryDate: policy.expiryDate,
    inspectionStatus: policy.inspectionStatus,
    inspectionLink: policy.inspectionLink,
    claimStatus: policy.claimStatus,
    claimStage: policy.claimStage,
    claimProgress: policy.claimProgress,
    claimComment: policy.claimComment,
    claimLink: policy.claimLink,
    orderDelivered: policy.orderDelivered,
  });
  const certUrl = normalizeInsuranceCertificateUrl(policy.certificateUrl);
  const inspectionUrl = normalizeInsuranceFlowUrl(policy.inspectionLink);
  const identifier = getDeviceIdentifier(policy);
  const expiringDaysRemaining =
    state.state !== 'expired'
      ? getAssuranceExpiringDaysRemaining(policy.expiryDate)
      : null;

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">
              {getDeviceTitle(policy)}
            </CardTitle>
            <CardDescription>
              {policy.policyNumber || 'Policy issuing…'} • {policy.provider}
            </CardDescription>
          </div>
          <Badge
            variant={
              state.state === 'activation_failed' ? 'destructive' : 'secondary'
            }
          >
            {getInsurancePolicyStateLabel(state.state)}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="text-sm space-y-1 text-muted-foreground">
        <p>
          Coverage:{' '}
          <strong className="text-foreground">
            ₦{policy.coverage.toLocaleString('en-NG')}
          </strong>
        </p>
        {identifier && <p>{identifier}</p>}
        {expiringDaysRemaining !== null && (
          <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            <span className="font-semibold">Protection Expiring Soon:</span>{' '}
            Coverage ends{' '}
            {expiringDaysRemaining === 0
              ? 'today'
              : expiringDaysRemaining === 1
                ? 'in 1 day'
                : `in ${expiringDaysRemaining} days`}
            . File any covered claim before expiration.
          </div>
        )}
        {policy.activationFailureReason && (
          <p className="text-destructive">{policy.activationFailureReason}</p>
        )}
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        {certUrl && (
          <Button variant="outline" size="sm" asChild>
            <a href={certUrl} target="_blank" rel="noopener noreferrer">
              <FileText className="mr-1.5 size-4" />
              Certificate
            </a>
          </Button>
        )}
        {state.state === 'inspection_required' && inspectionUrl && (
          <Button
            size="sm"
            onClick={() =>
              window.open(inspectionUrl, '_blank', 'noopener,noreferrer')
            }
          >
            <ShieldCheck className="mr-1.5 size-4" />
            Complete Pre-Loss Inspection
          </Button>
        )}
        {state.state === 'activating' &&
          policy.source === 'customer_activation' &&
          onCheckStatus && (
            <Button
              variant="outline"
              size="sm"
              disabled={checkingStatus}
              onClick={() => onCheckStatus(policy)}
            >
              {checkingStatus ? (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-1.5 size-4" />
              )}
              Check Status
            </Button>
          )}
        {(state.state === 'active_claimable' ||
          state.state === 'claim_in_progress') && (
          <Button size="sm" onClick={() => onOpenClaim(policy)}>
            <ExternalLink className="mr-1.5 size-4" />
            Report Damage / File a Claim
          </Button>
        )}
        {policy.orderId && (
          <Button variant="ghost" size="sm" asChild className="ml-auto">
            <Link
              href={asRoute(
                getHref(
                  `/account/orders/${policy.orderId}/insurance?policyId=${encodeURIComponent(policy.id)}`
                )
              )}
            >
              View Policy Details
            </Link>
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

export function isHistoricalAssurancePolicy(
  policy: CustomerInsurancePolicyDto
): boolean {
  return (
    resolveInsurancePolicyState({
      hasPolicy: true,
      policyStatus: policy.status,
      policyExpiryDate: policy.expiryDate,
      inspectionStatus: policy.inspectionStatus,
      inspectionLink: policy.inspectionLink,
      claimStatus: policy.claimStatus,
      claimStage: policy.claimStage,
      claimProgress: policy.claimProgress,
      claimComment: policy.claimComment,
      claimLink: policy.claimLink,
      orderDelivered: policy.orderDelivered,
    }).state === 'expired'
  );
}

export function AssuranceHistoricalPolicyCard({
  policy,
}: {
  policy: CustomerInsurancePolicyDto;
}) {
  return (
    <Card className="opacity-80">
      <CardHeader className="py-4">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-sm">
              {getDeviceTitle(policy)} ({policy.policyNumber || 'Expired'})
            </CardTitle>
            <CardDescription>{policy.provider}</CardDescription>
          </div>
          <Badge variant="outline">Expired</Badge>
        </div>
      </CardHeader>
    </Card>
  );
}

export function ActivatableAssuranceCard({
  item,
  onActivate,
}: {
  item: ActivatableAssuranceItemDto;
  onActivate: (item: ActivatableAssuranceItemDto) => void;
}) {
  return (
    <Card className="border-emerald-200 bg-emerald-50/40">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">{item.name}</CardTitle>
            <CardDescription>
              Order #{item.orderNumber || item.orderId.slice(0, 8)} • Coverage ₦
              {item.price.toLocaleString('en-NG')}
            </CardDescription>
          </div>
          <Badge className="bg-emerald-600">Delivered</Badge>
        </div>
      </CardHeader>
      <CardFooter className="pt-2 flex flex-wrap justify-between items-center gap-3">
        <span className="text-xs text-muted-foreground">
          {item.imei
            ? `IMEI: ${item.imei}`
            : item.serialNumber
              ? `S/N: ${item.serialNumber}`
              : 'Supply device identifier during activation'}
        </span>
        <Button onClick={() => onActivate(item)}>
          <ShieldCheck className="mr-2 size-4" />
          Activate Protection
        </Button>
      </CardFooter>
    </Card>
  );
}
