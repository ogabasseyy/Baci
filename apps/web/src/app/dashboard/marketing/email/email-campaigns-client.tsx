'use client';

import {
  AlertTriangle,
  Loader2,
  Mail,
  Send,
  ShieldCheck,
  Sparkles,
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
import { Textarea } from '@/components/ui/textarea';
import { fetchWithCsrf } from '@/lib/api-client';

interface TenantSummary {
  id: string;
  aws_tenant_name: string;
  from_email: string | null;
  reputation_status: 'healthy' | 'warning' | 'paused';
  daily_warmup_limit: number;
  monthly_send_limit: number;
}

interface CampaignItem {
  id: string;
  name: string;
  subject: string;
  segment: string;
  status: string;
  total_recipients: number;
  sent_count: number;
  delivered_count: number;
  bounce_count: number;
  complaint_count: number;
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

const SEGMENTS = [
  { value: 'recent_buyers_2026', label: '2026 Recent Buyers (Warm-Up)' },
  { value: 'all_active', label: 'All Active Subscribers' },
  { value: 'santa_wishers', label: 'Santa AI Wishers' },
  {
    value: 'santa_granted_unpurchased',
    label: 'Santa Wish Granted (Unpurchased)',
  },
  { value: 'santa_denied_bnpl', label: 'Santa Wish Denied (BNPL Offer)' },
];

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
  const [busyKey, setBusyKey] = useState<string | null>(null);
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
    setBusyKey(`preset:${presetId}`);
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
      setBusyKey(null);
    }
  };

  const handleCreateCustom = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusyKey('create-custom');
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
      setBusyKey(null);
    }
  };

  const handleSend = async (campaignId: string, testEmail?: string) => {
    setBusyKey(`${testEmail ? 'test' : 'send'}:${campaignId}`);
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
      await refreshState();
      setStatusMessage(
        json.summary?.mode === 'test'
          ? `Sent test email to ${testEmail}.`
          : json.summary?.mode === 'queued'
            ? 'Campaign queued for background delivery via AWS SES worker.'
            : `Sent batch of ${json.summary?.sent ?? 0} emails via AWS SES.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Send failed');
    } finally {
      setBusyKey(null);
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
            Stage any of the 5 QA-checked Santa 2026 campaigns in one click.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {(state?.santaPresets ?? []).map((preset) => (
            <Button
              key={preset.id}
              type="button"
              variant="outline"
              disabled={busyKey === `preset:${preset.id}`}
              onClick={() => void handleStagePreset(preset.id)}
            >
              {preset.label}
            </Button>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mail className="size-5 text-primary" />
            Create Custom Campaign
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => void handleCreateCustom(e)}
            className="space-y-4"
          >
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="campaign-name">Campaign Name</Label>
                <Input
                  id="campaign-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="December Flash Sale"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="campaign-segment">Audience Segment</Label>
                <select
                  id="campaign-segment"
                  value={segment}
                  onChange={(e) => setSegment(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs"
                >
                  {SEGMENTS.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="campaign-subject">Email Subject</Label>
              <Input
                id="campaign-subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Holiday gadget deals are live"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="campaign-body">Email Message</Label>
              <Textarea
                id="campaign-body"
                rows={4}
                value={textBody}
                onChange={(e) => setTextBody(e.target.value)}
                placeholder="Write your campaign message..."
                required
              />
            </div>
            <Button type="submit" disabled={busyKey === 'create-custom'}>
              Save Campaign Draft
            </Button>
          </form>
        </CardContent>
      </Card>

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

      <Card>
        <CardHeader>
          <CardTitle>Staged &amp; Sent Campaigns</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {(state?.campaigns ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No email campaigns yet. Stage a Santa 2026 preset above to get
              started.
            </p>
          ) : (
            (state?.campaigns ?? []).map((camp) => (
              <div
                key={camp.id}
                className="flex flex-col gap-3 rounded-lg border p-4 md:flex-row md:items-center md:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{camp.name}</span>
                    <Badge variant="secondary" className="capitalize">
                      {camp.status}
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {camp.subject}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Segment: {camp.segment} • Sent: {camp.sent_count} •
                    Delivered: {camp.delivered_count} • Bounced:{' '}
                    {camp.bounce_count}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="email"
                    aria-label={`Test email for ${camp.name}`}
                    placeholder="test@ogabassey.com"
                    value={testEmails[camp.id] ?? ''}
                    onChange={(e) =>
                      setTestEmails((prev) => ({
                        ...prev,
                        [camp.id]: e.target.value,
                      }))
                    }
                    className="w-48"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      !testEmails[camp.id] || busyKey === `test:${camp.id}`
                    }
                    onClick={() =>
                      void handleSend(camp.id, testEmails[camp.id])
                    }
                  >
                    Send Test
                  </Button>
                  <Button
                    type="button"
                    disabled={busyKey === `send:${camp.id}`}
                    onClick={() => void handleSend(camp.id)}
                  >
                    <Send className="mr-1.5 size-3.5" />
                    Send Batch
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
