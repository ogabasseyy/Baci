'use client';

import { CheckCircle2, Clock, Loader2, Mail, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { fetchWithCsrf } from '@/lib/api-client';
import {
  type EmailDomainConfig,
  type EmailDomainDnsRecord,
  EmailDomainDnsRecordsCard,
  EmailDomainErrorCard,
  EmailDomainLoadingCard,
  fetchEmailDomainConfig,
  RegisterEmailDomainCard,
  readEmailDomainApiResponse as readApiResponse,
  STATUS_BADGE_MAP,
} from './email-domain-cards';

export type { EmailDomainConfig, EmailDomainDnsRecord };

export function EmailDomainManager({
  initialConfig,
}: {
  initialConfig?: EmailDomainConfig | null;
} = {}) {
  const [config, setConfig] = useState(initialConfig ?? null);
  const [loading, setLoading] = useState(initialConfig === undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [toggling, setToggling] = useState(false);
  const mutationInFlight = useRef(false);
  const mutating = submitting || verifying || toggling;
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
    if (initialConfig !== undefined) return;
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
  }, [initialConfig]);

  const handleRegister = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedDomain = domainInput.trim().toLowerCase();
    if (!trimmedDomain) {
      setActionError('Enter a verified storefront domain, e.g. yourstore.com');
      return;
    }

    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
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
      mutationInFlight.current = false;
      setSubmitting(false);
    }
  };

  const handleVerify = async () => {
    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
    setVerifying(true);
    setActionError(null);
    try {
      const response = await fetchWithCsrf(
        '/api/merchant/email-domain/verify',
        { method: 'POST' }
      );
      const payload = await readApiResponse(response);
      setConfig(payload.domain ?? null);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to verify DNS records'
      );
    } finally {
      mutationInFlight.current = false;
      setVerifying(false);
    }
  };

  const handleToggleEnabled = async (enabled: boolean) => {
    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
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
      mutationInFlight.current = false;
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
    return <EmailDomainLoadingCard />;
  }

  if (loadError) {
    return (
      <EmailDomainErrorCard
        message={loadError}
        onRetry={() => void loadDomain()}
      />
    );
  }

  if (!config || replacing) {
    return (
      <RegisterEmailDomainCard
        domainInput={domainInput}
        submitting={submitting}
        actionError={actionError}
        hasExistingConfig={Boolean(config)}
        onDomainInputChange={setDomainInput}
        onSubmit={handleRegister}
        onCancel={() => {
          setReplacing(false);
          setActionError(null);
        }}
      />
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
              disabled={config.status !== 'verified' || mutating}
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
              disabled={mutating}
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
                disabled={mutating}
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

      <EmailDomainDnsRecordsCard
        records={config.records}
        copiedKey={copiedKey}
        onCopy={(key, value) => void handleCopy(key, value)}
      />
    </div>
  );
}
