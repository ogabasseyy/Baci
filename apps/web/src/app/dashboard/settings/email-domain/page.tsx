import { ChevronLeft, Mail } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Button } from '@/components/ui/button';
import {
  emailDomainGate,
  resolveMerchantForEmailDomain,
} from '@/lib/merchant-email-domain-access';
import { getMerchantEmailDomain } from '@/lib/merchant-email-domain-read';
import { getMerchantForUser } from '@/lib/merchant-server';
import { createClient } from '@/lib/supabase/server';
import { EmailDomainManager } from './email-domain-manager';

export const metadata: Metadata = {
  title: 'Custom Email Domain | Baci',
  description:
    'Configure and verify a custom sending domain for store customer emails.',
};

export default async function EmailDomainSettingsPage() {
  const { merchant } = await getMerchantForUser();

  if (!merchant) {
    redirect('/login');
  }

  let initialConfig:
    | Awaited<ReturnType<typeof getMerchantEmailDomain>>
    | undefined;
  try {
    const supabase = await createClient();
    const access = await resolveMerchantForEmailDomain(supabase);
    if (
      !('error' in access) &&
      access.merchantId === merchant.id &&
      !emailDomainGate(access)
    ) {
      initialConfig = await getMerchantEmailDomain(access.merchantId, supabase);
    }
  } catch {
    // The client preserves the authenticated API's retry behavior.
  }

  return (
    <div className="grid gap-6">
      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="icon"
          asChild
          aria-label="Back to settings"
        >
          <Link href="/dashboard/settings">
            <ChevronLeft className="size-4" />
          </Link>
        </Button>
        <div className="flex items-center gap-3">
          <div className="rounded-lg bg-primary/10 p-2">
            <Mail className="size-5 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Custom Email Domain
            </h1>
            <p className="text-sm text-muted-foreground">
              Verify your domain DNS records so orders and newsletters send from
              your own brand.
            </p>
          </div>
        </div>
      </div>

      <EmailDomainManager initialConfig={initialConfig} />
    </div>
  );
}
