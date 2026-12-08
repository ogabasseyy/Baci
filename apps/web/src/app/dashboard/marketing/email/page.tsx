import { ChevronLeft, Mail } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { getMerchantForUser } from '@/lib/merchant-server';
import { EmailCampaignsClient } from './email-campaigns-client';

export const metadata: Metadata = {
  title: 'Email Campaigns | Baci',
  description:
    'Stage, test, and send multi-tenant marketing campaigns powered by AWS SES.',
};

export default async function MarketingEmailPage() {
  const { merchant } = await getMerchantForUser();

  if (!merchant) {
    redirect('/login');
  }

  return (
    <div className="grid gap-6">
      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="icon"
          asChild
          aria-label="Back to marketing"
        >
          <Link href="/dashboard/marketing">
            <ChevronLeft className="size-4" />
          </Link>
        </Button>
        <div className="flex items-center gap-3">
          <div className="rounded-lg bg-primary/10 p-2">
            <Mail className="size-5 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Email Campaigns
            </h1>
            <p className="text-sm text-muted-foreground">
              Send segmented campaigns and Santa 2026 follow-ups with automatic
              bounce protection.
            </p>
          </div>
        </div>
      </div>

      <EmailCampaignsClient />
    </div>
  );
}
