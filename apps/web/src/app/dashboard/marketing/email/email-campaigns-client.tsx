'use client';

import { AlertTriangle, Loader2, ShieldCheck, Sparkles } from 'lucide-react';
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
import { fetchWithCsrf } from '@/lib/api-client';
import {
  type CampaignItem,
  CampaignListCard,
  CustomCampaignFormCard,
} from './email-campaign-sections';

interface TenantSummary {
  id: string;
  aws_tenant_name: string;
  from_email: string | null;
  reputation_status: 'healthy' | 'warning' | 'paused';
  daily_warmup_limit: number;
  monthly_send_limit: number;
}

interface SantaPreset {
  id: string;
  label: string;
  segment: string;
}

interface DashboardPayload {
  sesConfigured: boolean;
  tenant: TenantSummary | null;
  campaigns: CampaignItem[];
  santaPresets: SantaPreset[];
  error?: string;
}

async function fetchEmailCampaignState(): Promise<DashboardPayload> {
  const response = await fetch('/api/merchant/email-campaigns', {
    credentials: 'include',
    cache: 'no-store',
  });
  const payload = (await response.json().catch(() => ({}))) as DashboardPayload;
  if (!response.ok) {
    throw new Error(payload.error || 'Failed to load email campaigns');
  }
  return payload;
}

export function EmailCampaignsClient() {
  const [state, setState] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const busy = useRef(false);
  const [isBusy, setIsBusy] = useState(false);

  const beginAction = () => {
    if (busy.current) return false;
    busy.current = true;
    setIsBusy(true);
    return true;
  };
  const endAction = () => {
    busy.current = false;
    setIsBusy(false);
  };
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [segment, setSegment] = useState('recent_buyers_2026');
  const [textBody, setTextBody] = useState('');
  const [testEmails, setTestEmails] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    fetchEmailCampaignState()
      .then((payload) => {
        if (active) setState(payload);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Failed to load campaigns'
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

  const refreshState = async () => {
    setState(await fetchEmailCampaignState());
  };

  const handleStagePreset = async (presetId: string) => {
    if (!beginAction()) return;
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetchWithCsrf('/api/merchant/email-campaigns', {
        method: 'POST',
        body: JSON.stringify({ presetId }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to stage preset');
      await refreshState();
      setStatusMessage('Staged Santa 2026 campaign draft.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to stage preset');
    } finally {
      endAction();
    }
  };

  const handleCreateCustom = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!beginAction()) return;
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetchWithCsrf('/api/merchant/email-campaigns', {
        method: 'POST',
        body: JSON.stringify({ name, subject, segment, textBody }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to create campaign');
      setName('');
      setSubject('');
      setTextBody('');
      await refreshState();
      setStatusMessage('Campaign draft saved.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to create campaign'
      );
    } finally {
      endAction();
    }
  };

  const handleSend = async (campaignId: string, testEmail?: string) => {
    if (!beginAction()) return;
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetchWithCsrf(
        `/api/merchant/email-campaigns/${campaignId}/send`,
        {
          method: 'POST',
          body: JSON.stringify(testEmail ? { testEmail } : {}),
        }
      );
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        summary?: { sent: number; mode: string };
      };
      if (!res.ok) throw new Error(json.error || 'Send failed');
      setStatusMessage(
        json.summary?.mode === 'test'
          ? `Sent test email to ${testEmail}.`
          : json.summary?.mode === 'queued'
            ? 'Campaign queued for background delivery via AWS SES worker.'
            : `Sent batch of ${json.summary?.sent ?? 0} emails via AWS SES.`
      );
      try {
        await refreshState();
      } catch (refreshError) {
        setError(
          refreshError instanceof Error
            ? refreshError.message
            : 'Could not refresh campaigns'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Send failed');
    } finally {
      endAction();
    }
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-12">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
          <span className="ml-2 text-sm text-muted-foreground">
            Loading email marketing studio...
          </span>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-5 text-primary" />
                Isolated AWS SES Sender Tenant
              </CardTitle>
              <CardDescription>
                {state?.tenant
                  ? `${state.tenant.aws_tenant_name} • Daily warm-up cap: ${state.tenant.daily_warmup_limit} • Monthly fair-use cap: ${state.tenant.monthly_send_limit.toLocaleString()}`
                  : 'Tenant provisions automatically on first campaign send with isolated bounce & complaint protection.'}
              </CardDescription>
            </div>
            <Badge
              variant={
                state?.tenant?.reputation_status === 'paused'
                  ? 'destructive'
                  : 'default'
              }
            >
              {state?.tenant?.reputation_status ?? 'ready'}
            </Badge>
          </div>
        </CardHeader>
        {!state?.sesConfigured && (
          <CardContent>
            <div className="flex items-start gap-2 rounded-lg border border-amber-300/60 bg-amber-50/70 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>
                AWS SES credentials are not configured yet. Drafts can be staged
                now; run <code>aws login</code> and set{' '}
                <code>AWS_SES_ACCESS_KEY_ID</code> /{' '}
                <code>AWS_SES_SECRET_ACCESS_KEY</code> to send.
              </span>
            </div>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="size-5 text-primary" />
            Santa 2026 Quick-Stage Presets
          </CardTitle>
          <CardDescription>
            Stage any of the QA-checked Santa 2026 campaigns in one click.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {(state?.santaPresets ?? []).map((preset) => (
            <Button
              key={preset.id}
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={() => void handleStagePreset(preset.id)}
            >
              {preset.label}
            </Button>
          ))}
        </CardContent>
      </Card>

      <CustomCampaignFormCard
        name={name}
        subject={subject}
        segment={segment}
        textBody={textBody}
        busy={isBusy}
        onNameChange={setName}
        onSubjectChange={setSubject}
        onSegmentChange={setSegment}
        onTextBodyChange={setTextBody}
        onSubmit={(e) => void handleCreateCustom(e)}
      />

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      {statusMessage && (
        <p className="text-sm font-medium text-green-700 dark:text-green-400">
          {statusMessage}
        </p>
      )}

      <CampaignListCard
        campaigns={state?.campaigns ?? []}
        testEmails={testEmails}
        busy={isBusy}
        onTestEmailChange={(id, email) =>
          setTestEmails((prev) => ({ ...prev, [id]: email }))
        }
        onSend={(id, testEmail) => void handleSend(id, testEmail)}
      />
    </div>
  );
}
