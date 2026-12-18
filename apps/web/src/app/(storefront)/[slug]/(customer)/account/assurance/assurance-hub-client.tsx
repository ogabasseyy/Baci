'use client';

import { normalizeInsuranceFlowUrl } from '@baci/shared/insurance';
import {
  AlertTriangle,
  ArrowLeft,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useMerchant } from '@/hooks/use-merchant-client';
import { fetchWithCsrf } from '@/lib/api-client';
import type {
  ActivatableAssuranceItemDto,
  CustomerInsurancePolicyDto,
} from '@/lib/insurance/customer-insurance-data';
import {
  launchCustomerPolicySdk,
  type MyCoverSdkAction,
} from '@/lib/insurance/mycover-sdk-launch';
import { asRoute } from '@/lib/routes';
import { AssuranceActivationDialog } from './assurance-activation-dialog';
import {
  ActivatableAssuranceCard,
  AssuranceHistoricalPolicyCard,
  AssurancePolicyCard,
  isHistoricalAssurancePolicy,
} from './assurance-policy-card';

interface PoliciesApiResponse {
  policies: CustomerInsurancePolicyDto[];
  activatableItems: ActivatableAssuranceItemDto[];
  mycoverPublicKey: string | null;
  isTestMode: boolean;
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
  const [checkingPolicyId, setCheckingPolicyId] = useState<string | null>(null);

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

  const handleCheckStatus = async (policy: CustomerInsurancePolicyDto) => {
    if (checkingPolicyId) return;
    setCheckingPolicyId(policy.id);
    setError(null);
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
      await loadPolicies();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to check activation status.'
      );
    } finally {
      setCheckingPolicyId(null);
    }
  };

  const launchPolicySdk = (
    policy: CustomerInsurancePolicyDto,
    action: MyCoverSdkAction
  ) => {
    const launched = launchCustomerPolicySdk({
      policy,
      action,
      publicKeyOverride: data.mycoverPublicKey,
      callback: () => {
        void loadPolicies();
      },
    });
    if (!launched) {
      setError(
        `Unable to launch ${action} window right now. Please contact support.`
      );
    }
  };

  const handleOpenClaim = (policy: CustomerInsurancePolicyDto) => {
    const safeClaim = normalizeInsuranceFlowUrl(policy.claimLink);
    if (safeClaim) {
      window.open(safeClaim, '_blank', 'noopener,noreferrer');
      return;
    }
    launchPolicySdk(policy, 'claim');
  };

  const activePolicies = data.policies.filter(
    (p) => !isHistoricalAssurancePolicy(p)
  );
  const historicalPolicies = data.policies.filter(isHistoricalAssurancePolicy);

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
                  <ActivatableAssuranceCard
                    key={item.orderItemId}
                    item={item}
                    onActivate={setActivatingItem}
                  />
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
                {activePolicies.map((policy) => (
                  <AssurancePolicyCard
                    key={policy.id}
                    policy={policy}
                    getHref={getHref}
                    onOpenClaim={handleOpenClaim}
                    onRenewPolicy={(p) => launchPolicySdk(p, 'renewal')}
                    onCheckStatus={(selected) =>
                      void handleCheckStatus(selected)
                    }
                    checkingStatus={checkingPolicyId === policy.id}
                  />
                ))}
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
                  <AssuranceHistoricalPolicyCard
                    key={policy.id}
                    policy={policy}
                    onRenewPolicy={(p) => launchPolicySdk(p, 'renewal')}
                  />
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
