'use client';

import {
  getAssuranceExpiringDaysRemaining,
  getInsurancePolicyStateLabel,
  normalizeInsuranceCertificateUrl,
  normalizeInsuranceFlowUrl,
  resolveInsurancePolicyState,
} from '@baci/shared/insurance';
import mycoverai from '@mycoverai/mca-javascript-sdk';
import {
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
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
import { useMerchant } from '@/hooks/use-merchant-client';
import type {
  ActivatableAssuranceItemDto,
  CustomerInsurancePolicyDto,
} from '@/lib/insurance/customer-insurance-data';
import { asRoute } from '@/lib/routes';
import { AssuranceActivationDialog } from './assurance-activation-dialog';

interface PoliciesApiResponse {
  policies: CustomerInsurancePolicyDto[];
  activatableItems: ActivatableAssuranceItemDto[];
  mycoverPublicKey: string | null;
  isTestMode: boolean;
}

function getDeviceTitle(policy: CustomerInsurancePolicyDto): string {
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

function getDeviceIdentifier(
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

async function fetchPoliciesForMerchant(
  merchantId?: string
): Promise<PoliciesApiResponse> {
  const qs = merchantId ? `?merchantId=${encodeURIComponent(merchantId)}` : '';
  const res = await fetch(`/api/insurance/policies${qs}`);
  if (res.status === 401) {
    throw new Error(
      'Please sign in to view and manage your Ogabassey Assurance.'
    );
  }
  if (!res.ok) {
    throw new Error('Failed to load assurance policies.');
  }
  return (await res.json()) as PoliciesApiResponse;
}

export function AssuranceHubClient() {
  const { merchant, basePath } = useMerchant();
  const resolvedBasePath = basePath || '';
  const getHref = (path: string) => `${resolvedBasePath}${path}`;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<PoliciesApiResponse>({
    policies: [],
    activatableItems: [],
    mycoverPublicKey: null,
    isTestMode: false,
  });
  const [activatingItem, setActivatingItem] =
    useState<ActivatableAssuranceItemDto | null>(null);

  const loadPolicies = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchPoliciesForMerchant(merchant?.id));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load policies right now.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    async function run() {
      setLoading(true);
      setError(null);
      try {
        const json = await fetchPoliciesForMerchant(merchant?.id);
        if (!ignore) setData(json);
      } catch (err) {
        if (!ignore) {
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to load policies right now.'
          );
        }
      } finally {
        if (!ignore) setLoading(false);
      }
    }
    void run();
    return () => {
      ignore = true;
    };
  }, [merchant?.id]);

  const handleOpenClaim = (policy: CustomerInsurancePolicyDto) => {
    const safeClaim = normalizeInsuranceFlowUrl(policy.claimLink);
    if (safeClaim) {
      window.open(safeClaim, '_blank', 'noopener,noreferrer');
      return;
    }

    const publicKey =
      data.mycoverPublicKey || process.env.NEXT_PUBLIC_MYCOVER_PUBLIC_KEY;
    const productId =
      policy.mycoverProductId ||
      process.env.NEXT_PUBLIC_MYCOVER_GADGET_PRODUCT_ID;

    if (!publicKey || !productId) {
      setError(
        'Unable to launch claim window right now. Please contact support.'
      );
      return;
    }

    mycoverai({
      action: 'claim',
      pk: publicKey,
      pid: [productId],
      policy_number: policy.policyNumber || undefined,
      callback: () => {
        void loadPolicies();
      },
    });
  };

  const activePolicies = data.policies.filter(
    (p) => (p.status || '').toLowerCase() !== 'expired'
  );
  const historicalPolicies = data.policies.filter(
    (p) => (p.status || '').toLowerCase() === 'expired'
  );

  return (
    <div className="container mx-auto max-w-4xl px-4 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            href={asRoute(getHref('/account'))}
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-1"
          >
            <ArrowLeft className="size-4" /> Back to Account
          </Link>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <ShieldCheck className="size-6 text-emerald-600" />
            Ogabassey Assurance
          </h1>
          <p className="text-sm text-muted-foreground">
            Activate post-delivery protection, complete inspection, or report
            damage to file a claim.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadPolicies()}>
          <RefreshCw className="mr-2 size-4" /> Refresh
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="size-8 animate-spin text-muted-foreground" />
        </div>
      ) : error ? (
        <Card className="border-destructive/40">
          <CardContent className="p-8 text-center space-y-3">
            <AlertTriangle className="size-10 mx-auto text-destructive" />
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button variant="outline" onClick={() => void loadPolicies()}>
              Try Again
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {data.activatableItems.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-lg font-semibold">Ready to Activate</h2>
              <div className="grid gap-4">
                {data.activatableItems.map((item) => (
                  <Card
                    key={item.orderItemId}
                    className="border-emerald-200 bg-emerald-50/40"
                  >
                    <CardHeader className="pb-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <CardTitle className="text-base">
                            {item.name}
                          </CardTitle>
                          <CardDescription>
                            Order #
                            {item.orderNumber || item.orderId.slice(0, 8)} •
                            Coverage ₦{item.price.toLocaleString('en-NG')}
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
                      <Button onClick={() => setActivatingItem(item)}>
                        <ShieldCheck className="mr-2 size-4" />
                        Activate Protection
                      </Button>
                    </CardFooter>
                  </Card>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-4">
            <h2 className="text-lg font-semibold">
              Active &amp; Processing Policies
            </h2>
            {activePolicies.length === 0 ? (
              <Card>
                <CardContent className="p-8 text-center space-y-2">
                  <ShieldCheck className="size-10 mx-auto text-muted-foreground/50" />
                  <p className="font-medium">
                    No active protection policies yet
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Enable Ogabassey Assurance on any eligible device at
                    checkout to protect against accidental and screen damage.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-4">
                {activePolicies.map((policy) => {
                  const state = resolveInsurancePolicyState({
                    hasPolicy: true,
                    policyStatus: policy.status,
                    inspectionStatus: policy.inspectionStatus,
                    inspectionLink: policy.inspectionLink,
                    claimStatus: policy.claimStatus,
                    claimStage: policy.claimStage,
                    claimProgress: policy.claimProgress,
                    claimComment: policy.claimComment,
                    claimLink: policy.claimLink,
                    orderDelivered: policy.orderDelivered,
                  });
                  const certUrl = normalizeInsuranceCertificateUrl(
                    policy.certificateUrl
                  );
                  const inspectionUrl = normalizeInsuranceFlowUrl(
                    policy.inspectionLink
                  );
                  const identifier = getDeviceIdentifier(policy);
                  const expiringDaysRemaining =
                    state.state !== 'expired'
                      ? getAssuranceExpiringDaysRemaining(policy.expiryDate)
                      : null;

                  return (
                    <Card key={policy.id}>
                      <CardHeader className="pb-2">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <CardTitle className="text-base">
                              {getDeviceTitle(policy)}
                            </CardTitle>
                            <CardDescription>
                              {policy.policyNumber || 'Policy issuing…'} •{' '}
                              {policy.provider}
                            </CardDescription>
                          </div>
                          <Badge
                            variant={
                              state.state === 'activation_failed'
                                ? 'destructive'
                                : 'secondary'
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
                            <span className="font-semibold">
                              Protection Expiring Soon:
                            </span>{' '}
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
                          <p className="text-destructive">
                            {policy.activationFailureReason}
                          </p>
                        )}
                      </CardContent>
                      <CardFooter className="flex flex-wrap gap-2">
                        {certUrl && (
                          <Button variant="outline" size="sm" asChild>
                            <a
                              href={certUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <FileText className="mr-1.5 size-4" />
                              Certificate
                            </a>
                          </Button>
                        )}
                        {state.state === 'inspection_required' &&
                          inspectionUrl && (
                            <Button
                              size="sm"
                              onClick={() =>
                                window.open(
                                  inspectionUrl,
                                  '_blank',
                                  'noopener,noreferrer'
                                )
                              }
                            >
                              <ShieldCheck className="mr-1.5 size-4" />
                              Complete Pre-Loss Inspection
                            </Button>
                          )}
                        {(state.state === 'active_claimable' ||
                          state.state === 'claim_in_progress') && (
                          <Button
                            size="sm"
                            onClick={() => handleOpenClaim(policy)}
                          >
                            <ExternalLink className="mr-1.5 size-4" />
                            Report Damage / File a Claim
                          </Button>
                        )}
                        {policy.orderId && (
                          <Button
                            variant="ghost"
                            size="sm"
                            asChild
                            className="ml-auto"
                          >
                            <Link
                              href={asRoute(
                                getHref(
                                  `/account/orders/${policy.orderId}/insurance`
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
                })}
              </div>
            )}
          </section>

          {historicalPolicies.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-lg font-semibold">
                Past &amp; Expired Policies
              </h2>
              <div className="grid gap-3">
                {historicalPolicies.map((policy) => (
                  <Card key={policy.id} className="opacity-80">
                    <CardHeader className="py-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <CardTitle className="text-sm">
                            {getDeviceTitle(policy)} (
                            {policy.policyNumber || 'Expired'})
                          </CardTitle>
                          <CardDescription>{policy.provider}</CardDescription>
                        </div>
                        <Badge variant="outline">Expired</Badge>
                      </div>
                    </CardHeader>
                  </Card>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {activatingItem && (
        <AssuranceActivationDialog
          key={activatingItem.orderItemId}
          item={activatingItem}
          open={Boolean(activatingItem)}
          onOpenChange={(open) => {
            if (!open) setActivatingItem(null);
          }}
          onActivated={() => {
            void loadPolicies();
          }}
        />
      )}
    </div>
  );
}
