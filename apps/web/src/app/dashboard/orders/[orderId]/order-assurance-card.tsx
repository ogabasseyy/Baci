import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

export interface DashboardOrderPolicySummary {
  id: string;
  mycover_policy_number: string | null;
  status: string | null;
  source: string;
  provider_name: string | null;
  coverage_amount: number;
  premium_amount: number;
  inspection_status: string | null;
  claim_status: string | null;
}

interface OrderAssuranceCardProps {
  hasAssuranceItems: boolean;
  policies: DashboardOrderPolicySummary[];
}

export function OrderAssuranceCard({
  hasAssuranceItems,
  policies,
}: OrderAssuranceCardProps) {
  if (!hasAssuranceItems && policies.length === 0) {
    return null;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Ogabassey Assurance</CardTitle>
        <CardDescription>Device protection lifecycle</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {policies.length > 0 ? (
          policies.map((policy) => (
            <div key={policy.id} className="rounded-md border p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold">
                  {policy.mycover_policy_number || 'Issuing policy'}
                </span>
                <span className="text-xs uppercase font-medium text-muted-foreground">
                  {policy.status || 'pending'}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {policy.provider_name || 'Sovereign Trust Insurance Plc'}
                {policy.inspection_status
                  ? ` • Inspection: ${policy.inspection_status}`
                  : ''}
                {policy.claim_status ? ` • Claim: ${policy.claim_status}` : ''}
              </p>
            </div>
          ))
        ) : (
          <p className="text-xs text-muted-foreground">
            Customer-initiated activation: protection activates once delivered
            and the customer taps <strong>Activate Protection</strong> in
            Profile or Orders.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
