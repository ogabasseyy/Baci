import { ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import type { Policy } from './insurance-policy-types';

interface InsurancePolicyDetailsProps {
  policy: Policy;
  locale: string;
}

function formatPolicyDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'numeric',
    timeZone: 'UTC',
    year: 'numeric',
  }).format(date);
}

export function InsurancePolicyDetails({
  policy,
  locale,
}: InsurancePolicyDetailsProps) {
  const showClaimStatus = Boolean(
    policy.claimStage || (policy.claimStatus && policy.claimStatus !== 'None')
  );

  return (
    <>
      <dl className="oga-insurance-facts grid grid-cols-2 gap-4">
        <div>
          <dt className="text-sm font-medium text-muted-foreground">
            Start Date
          </dt>
          <dd className="font-semibold">
            {formatPolicyDate(policy.startDate, locale)}
          </dd>
        </div>
        <div>
          <dt className="text-sm font-medium text-muted-foreground">
            Expiry Date
          </dt>
          <dd className="font-semibold">
            {formatPolicyDate(policy.expiryDate, locale)}
          </dd>
        </div>
        <div>
          <dt className="text-sm font-medium text-muted-foreground">
            Coverage Amount
          </dt>
          <dd className="font-semibold">
            ₦{policy.coverage.toLocaleString(locale)}
          </dd>
        </div>
        <div>
          <dt className="text-sm font-medium text-muted-foreground">
            Premium Paid
          </dt>
          <dd className="font-semibold">
            ₦{policy.premium.toLocaleString(locale)}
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

      {showClaimStatus && (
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
    </>
  );
}
