'use client';

import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Globe,
  Loader2,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useState } from 'react';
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
import { Switch } from '@/components/ui/switch';
import { fetchWithCsrf } from '@/lib/api-client';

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

interface EmailDomainApiResponse {
  domain?: EmailDomainConfig | null;
  error?: string;
}

const STATUS_BADGE_MAP: Record<
  EmailDomainConfig['status'],
  { label: string; variant: 'default' | 'secondary' | 'destructive' }
> = {
  verified: { label: 'Verified', variant: 'default' },
  pending: { label: 'Pending DNS', variant: 'secondary' },
  failed: { label: 'Verification Failed', variant: 'destructive' },
};

async function readApiResponse(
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

async function fetchEmailDomainConfig(): Promise<EmailDomainConfig | null> {
  const response = await fetch('/api/merchant/email-domain', {
    credentials: 'include',
    cache: 'no-store',
  });
  const payload = await readApiResponse(response);
  return payload.domain ?? null;
}

export function EmailDomainManager() {
  const [config, setConfig] = useState<EmailDomainConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadDomain = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setConfig(await fetchEmailDomainConfig());
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : 'Failed to load email domain'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    fetchEmailDomainConfig()
      .then((domain) => {
        if (active) setConfig(domain);
      })
      .catch((error: unknown) => {
        if (active) {
          setLoadError(
            error instanceof Error
              ? error.message
              : 'Failed to load email domain'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleRegister = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedDomain = domainInput.trim().toLowerCase();
    if (!trimmedDomain) {
      setActionError('Enter a verified storefront domain, e.g. yourstore.com');
      return;
    }

    setSubmitting(true);
    setActionError(null);
    try {
      const response = await fetchWithCsrf('/api/merchant/email-domain', {
        method: 'POST',
        body: JSON.stringify({ domain: trimmedDomain }),
      });
      const payload = await readApiResponse(response);
      setConfig(payload.domain ?? null);
      setDomainInput('');
      setReplacing(false);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to register domain'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async () => {
    setVerifying(true);
    setActionError(null);
    try {
      const response = await fetchWithCsrf(
        '/api/merchant/email-domain/verify',
        {
          method: 'POST',
        }
      );
      const payload = await readApiResponse(response);
      setConfig(payload.domain ?? null);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to verify DNS records'
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleToggleEnabled = async (enabled: boolean) => {
    setToggling(true);
    setActionError(null);
    try {
      const response = await fetchWithCsrf('/api/merchant/email-domain', {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      });
      const payload = await readApiResponse(response);
      setConfig(payload.domain ?? null);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to update setting'
      );
    } finally {
      setToggling(false);
    }
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      setActionError('Unable to copy to clipboard');
    }
  };

  if (loading) {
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

  if (loadError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <AlertCircle className="size-5" />
            Unable to load email domain
          </CardTitle>
          <CardDescription>{loadError}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={() => void loadDomain()}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!config || replacing) {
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
          <form onSubmit={handleRegister} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="custom-email-domain">Storefront Domain</Label>
              <Input
                id="custom-email-domain"
                type="text"
                placeholder="ogabassey.com"
                value={domainInput}
                onChange={(event) => setDomainInput(event.target.value)}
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
              {config && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setReplacing(false);
                    setActionError(null);
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>
    );
  }

  const badge = STATUS_BADGE_MAP[config.status];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Mail className="size-5 text-primary" />
                {config.domain}
              </CardTitle>
              <CardDescription className="mt-1">
                Customer mail sends from <code>orders@{config.domain}</code>,{' '}
                <code>newsletter@{config.domain}</code>, and{' '}
                <code>hello@{config.domain}</code>.
              </CardDescription>
            </div>
            <Badge variant={badge.variant} className="gap-1">
              {config.status === 'verified' ? (
                <CheckCircle2 className="size-3.5" />
              ) : (
                <Clock className="size-3.5" />
              )}
              {badge.label}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center justify-between rounded-lg border p-4">
            <div>
              <Label
                htmlFor="email-domain-enabled"
                className="text-base font-medium"
              >
                Enable custom domain sending
              </Label>
              <p className="text-sm text-muted-foreground">
                {config.status === 'verified'
                  ? 'Route customer emails through your verified domain.'
                  : 'Verify your DNS records below before enabling custom sending.'}
              </p>
            </div>
            <Switch
              id="email-domain-enabled"
              checked={config.enabled}
              disabled={config.status !== 'verified' || toggling}
              onCheckedChange={(checked) => void handleToggleEnabled(checked)}
            />
          </div>

          {actionError && (
            <p role="alert" className="text-sm text-destructive">
              {actionError}
            </p>
          )}

          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleVerify()}
              disabled={verifying}
            >
              {verifying ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 size-4" />
              )}
              Verify DNS Records
            </Button>
            {config.status !== 'verified' && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setDomainInput(config.domain);
                  setReplacing(true);
                  setActionError(null);
                }}
              >
                Change Domain
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {config.records.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Required DNS Records</CardTitle>
            <CardDescription>
              Add these records at your DNS provider (such as Cloudflare or
              Namecheap), then click Verify DNS Records.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {config.records.map((record) => {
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
                          onClick={() => void handleCopy(hostKey, record.host)}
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
                          onClick={() =>
                            void handleCopy(valueKey, record.value)
                          }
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
      )}
    </div>
  );
}
