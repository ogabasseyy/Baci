'use client';

import { AlertTriangle, Mail, Send, ShieldCheck } from 'lucide-react';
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
import type { EmailCampaignDashboard } from '@/lib/aws-ses/email-campaign-dashboard';
import { SES_RATE_USD, SES_SEND_UNIT } from './ses-pricing';

export interface CampaignItem {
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

export const EMAIL_CAMPAIGN_SEGMENTS = [
  { value: 'recent_buyers_2026', label: '2026 Recent Buyers (Warm-Up)' },
  { value: 'all_active', label: 'All Active Subscribers' },
  { value: 'santa_wishers', label: 'Santa AI Wishers' },
  {
    value: 'santa_granted_unpurchased',
    label: 'Santa Wish Granted (Unpurchased)',
  },
  { value: 'santa_denied_bnpl', label: 'Santa Wish Denied (BNPL Offer)' },
];

export function CustomCampaignFormCard({
  name,
  subject,
  segment,
  textBody,
  busy,
  onNameChange,
  onSubjectChange,
  onSegmentChange,
  onTextBodyChange,
  onSubmit,
}: {
  name: string;
  subject: string;
  segment: string;
  textBody: string;
  busy: boolean;
  onNameChange: (value: string) => void;
  onSubjectChange: (value: string) => void;
  onSegmentChange: (value: string) => void;
  onTextBodyChange: (value: string) => void;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Mail className="size-5 text-primary" />
          Create Custom Campaign
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="campaign-name">Campaign Name</Label>
              <Input
                id="campaign-name"
                value={name}
                onChange={(e) => onNameChange(e.target.value)}
                placeholder="December Flash Sale"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="campaign-segment">Audience Segment</Label>
              <select
                id="campaign-segment"
                value={segment}
                onChange={(e) => onSegmentChange(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs"
              >
                {EMAIL_CAMPAIGN_SEGMENTS.map((item) => (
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
              onChange={(e) => onSubjectChange(e.target.value)}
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
              onChange={(e) => onTextBodyChange(e.target.value)}
              placeholder="Write your campaign message..."
              required
            />
          </div>
          <Button type="submit" disabled={busy}>
            Save Campaign Draft
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function CampaignListCard({
  campaigns,
  testEmails,
  busy,
  onTestEmailChange,
  onSend,
}: {
  campaigns: CampaignItem[];
  testEmails: Record<string, string>;
  busy: boolean;
  onTestEmailChange: (campaignId: string, email: string) => void;
  onSend: (campaignId: string, testEmail?: string) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Staged &amp; Sent Campaigns</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {campaigns.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No email campaigns yet. Stage a Santa 2026 preset above to get
            started.
          </p>
        ) : (
          campaigns.map((camp) => (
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
                <p className="text-sm text-muted-foreground">{camp.subject}</p>
                <p className="text-xs text-muted-foreground">
                  Segment: {camp.segment} • Sent: {camp.sent_count} • Delivered:{' '}
                  {camp.delivered_count} • Bounced: {camp.bounce_count} •
                  Complaints: {camp.complaint_count}
                </p>
                <p className="text-xs text-muted-foreground">
                  Estimated SES usage $
                  {((camp.sent_count * SES_RATE_USD) / SES_SEND_UNIT).toFixed(
                    2
                  )}{' '}
                  USD at ${SES_RATE_USD} per{' '}
                  {SES_SEND_UNIT.toLocaleString('en-US')} sends, excluding fixed
                  fees and extras.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="email"
                  aria-label={`Test email for ${camp.name}`}
                  placeholder="test@ogabassey.com"
                  value={testEmails[camp.id] ?? ''}
                  onChange={(e) => onTestEmailChange(camp.id, e.target.value)}
                  className="w-48"
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={!testEmails[camp.id] || busy}
                  onClick={() => onSend(camp.id, testEmails[camp.id])}
                >
                  Send Test
                </Button>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => onSend(camp.id)}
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
  );
}

export function CampaignTenantCard({
  tenant,
  sesConfigured,
}: {
  tenant: EmailCampaignDashboard['tenant'];
  sesConfigured: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-5 text-primary" />
              Isolated AWS SES Sender Tenant
            </CardTitle>
            <CardDescription>
              {tenant
                ? `${tenant.aws_tenant_name} • Daily warm-up cap: ${tenant.daily_warmup_limit} • Monthly fair-use cap: ${tenant.monthly_send_limit.toLocaleString()}`
                : 'Tenant provisions automatically on first campaign send with isolated bounce & complaint protection.'}
            </CardDescription>
          </div>
          <Badge
            variant={
              tenant?.reputation_status === 'paused' ? 'destructive' : 'default'
            }
          >
            {tenant?.reputation_status ?? 'ready'}
          </Badge>
        </div>
      </CardHeader>
      {!sesConfigured && (
        <CardContent>
          <div className="flex items-start gap-2 rounded-lg border border-amber-300/60 bg-amber-50/70 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              Direct test emails are unavailable. You can save drafts. Batch
              delivery requires a verified sender and a configured campaign
              worker.
            </span>
          </div>
        </CardContent>
      )}
    </Card>
  );
}
