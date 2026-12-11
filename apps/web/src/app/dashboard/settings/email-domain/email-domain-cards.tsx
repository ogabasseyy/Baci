'use client';

import { AlertCircle, Check, Copy, Globe, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface EmailDomainDnsRecord {
  type: 'TXT' | 'CNAME';
  host: string;
  value: string;
}

export interface EmailDomainConfig {
  domain: string;
  senderLocalPart: string;
  status: 'pending' | 'verified' | 'failed';
  enabled: boolean;
  records: EmailDomainDnsRecord[];
}

export interface EmailDomainApiResponse {
  domain?: EmailDomainConfig | null;
  error?: string;
}

export const STATUS_BADGE_MAP: Record<
  EmailDomainConfig['status'],
  { label: string; variant: 'default' | 'secondary' | 'destructive' }
> = {
  verified: { label: 'Verified', variant: 'default' },
  pending: { label: 'Pending DNS', variant: 'secondary' },
  failed: { label: 'Verification Failed', variant: 'destructive' },
};

export async function readEmailDomainApiResponse(
  response: Response
): Promise<EmailDomainApiResponse> {
  const payload = (await response
    .json()
    .catch(() => ({}))) as EmailDomainApiResponse;
  if (!response.ok) {
    throw new Error(payload.error || 'Email domain request failed');
  }
  return payload;
}

export async function fetchEmailDomainConfig(): Promise<EmailDomainConfig | null> {
  const response = await fetch('/api/merchant/email-domain', {
    credentials: 'include',
    cache: 'no-store',
  });
  const payload = await readEmailDomainApiResponse(response);
  return payload.domain ?? null;
}

export function EmailDomainLoadingCard() {
  return (
    <Card>
      <CardContent className="flex items-center justify-center py-12">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
        <span className="ml-2 text-sm text-muted-foreground">
          Loading email domain configuration...
        </span>
      </CardContent>
    </Card>
  );
}

export function EmailDomainErrorCard({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-destructive">
          <AlertCircle className="size-5" />
          Unable to load email domain
        </CardTitle>
        <CardDescription>{message}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </CardContent>
    </Card>
  );
}

export function RegisterEmailDomainCard({
  domainInput,
  submitting,
  actionError,
  hasExistingConfig,
  onDomainInputChange,
  onSubmit,
  onCancel,
}: {
  domainInput: string;
  submitting: boolean;
  actionError: string | null;
  hasExistingConfig: boolean;
  onDomainInputChange: (value: string) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Globe className="size-5 text-primary" />
          Register Custom Sending Domain
        </CardTitle>
        <CardDescription>
          Send order confirmations, newsletter welcomes, and customer updates
          from your own verified storefront domain instead of Baci&apos;s
          default address.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="custom-email-domain">Storefront Domain</Label>
            <Input
              id="custom-email-domain"
              type="text"
              placeholder="ogabassey.com"
              value={domainInput}
              onChange={(event) => onDomainInputChange(event.target.value)}
              disabled={submitting}
            />
            <p className="text-xs text-muted-foreground">
              Must match an active verified storefront domain in your Baci
              account.
            </p>
          </div>

          {actionError && (
            <p role="alert" className="text-sm text-destructive">
              {actionError}
            </p>
          )}

          <div className="flex items-center gap-2">
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="mr-2 size-4 animate-spin" />}
              Register Domain
            </Button>
            {hasExistingConfig && (
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function EmailDomainDnsRecordsCard({
  records,
  copiedKey,
  onCopy,
}: {
  records: EmailDomainDnsRecord[];
  copiedKey: string | null;
  onCopy: (key: string, value: string) => void;
}) {
  if (records.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Required DNS Records</CardTitle>
        <CardDescription>
          Add these records at your DNS provider (such as Cloudflare or
          Namecheap), then click Verify DNS Records.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {records.map((record) => {
          const hostKey = `${record.type}-host-${record.host}`;
          const valueKey = `${record.type}-value-${record.host}`;

          return (
            <div
              key={`${record.type}-${record.host}`}
              className="space-y-3 rounded-lg border p-4"
            >
              <div className="flex items-center justify-between">
                <Badge variant="outline">{record.type}</Badge>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    Host / Name
                  </span>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 truncate rounded bg-muted px-2 py-1 text-xs">
                      {record.host}
                    </code>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Copy ${record.type} host`}
                      onClick={() => onCopy(hostKey, record.host)}
                    >
                      {copiedKey === hostKey ? (
                        <Check className="size-4 text-green-600" />
                      ) : (
                        <Copy className="size-4" />
                      )}
                    </Button>
                  </div>
                </div>
                <div className="space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    Value / Target
                  </span>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 truncate rounded bg-muted px-2 py-1 text-xs">
                      {record.value}
                    </code>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Copy ${record.type} value`}
                      onClick={() => onCopy(valueKey, record.value)}
                    >
                      {copiedKey === valueKey ? (
                        <Check className="size-4 text-green-600" />
                      ) : (
                        <Copy className="size-4" />
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
