'use client';

import { Copy, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type {
  DomainLifecycleState,
  DomainVerificationRecord,
} from '@/schemas/cloudflare-saas';

export interface DomainOnboardingState {
  domain: string;
  lifecycleState: DomainLifecycleState;
  verificationRecords: DomainVerificationRecord[];
}

const LIFECYCLE_LABELS: Record<DomainLifecycleState, string> = {
  provisioning: 'Provisioning',
  pending_verification: 'Pending DNS Verification',
  verifying_routing: 'Verifying Routing',
  active: 'Active',
  deleting: 'Deleting',
  deleting_reconciling: 'Finalizing Deletion',
};

interface DnsVerificationRecordsAlertProps {
  isRefreshing: boolean;
  onCopy: (value: string) => void;
  onRefresh: (domain: string) => void;
  onboardingState: DomainOnboardingState;
}

export function DnsVerificationRecordsAlert({
  isRefreshing,
  onCopy,
  onRefresh,
  onboardingState,
}: DnsVerificationRecordsAlertProps) {
  return (
    <Alert>
      <div className="flex items-center justify-between gap-2 mb-2">
        <AlertTitle className="mb-0">
          DNS Verification for {onboardingState.domain}
        </AlertTitle>
        <Badge variant="secondary">
          {LIFECYCLE_LABELS[onboardingState.lifecycleState]}
        </Badge>
      </div>
      <AlertDescription className="space-y-3">
        <p>
          Add all required DNS records below at your DNS provider. If TXT
          records are still provisioning, refresh this list without
          re-submitting the domain.
        </p>
        <div className="space-y-2">
          {onboardingState.verificationRecords.map((record) => (
            <div
              key={`${record.type}-${record.name}-${record.value}`}
              className="grid gap-1.5 p-3 bg-background rounded border text-sm"
            >
              <div className="grid grid-cols-[80px_1fr] gap-2 items-center">
                <span className="font-semibold text-muted-foreground">
                  Type:
                </span>
                <span className="font-mono">{record.type}</span>
              </div>
              <div className="grid grid-cols-[80px_1fr] gap-2 items-center">
                <span className="font-semibold text-muted-foreground">
                  Host:
                </span>
                <code className="break-all font-mono">{record.name}</code>
              </div>
              <div className="grid grid-cols-[80px_1fr] gap-2 items-center">
                <span className="font-semibold text-muted-foreground">
                  Value:
                </span>
                <div className="flex items-center gap-2">
                  <code className="bg-muted px-1 py-0.5 rounded break-all">
                    {record.value}
                  </code>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    onClick={() => onCopy(record.value)}
                  >
                    <Copy className="size-3" />
                    <span className="sr-only">Copy value</span>
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between pt-1">
          <p className="text-xs text-muted-foreground">
            DNS changes can take a few minutes to propagate.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isRefreshing}
            onClick={() => onRefresh(onboardingState.domain)}
          >
            <RefreshCw
              className={`size-3.5 mr-1.5 ${isRefreshing ? 'animate-spin' : ''}`}
            />
            Refresh DNS Records
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
