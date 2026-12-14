import {
  BadgeCheck,
  ChevronRight,
  CreditCard,
  Mail,
  Receipt,
  Shield,
  ShieldCheck,
  Truck,
  Users,
} from 'lucide-react';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ChangeStoreUrl } from '@/app/dashboard/settings/components/change-store-url';
import { SettingsForm } from '@/app/dashboard/settings/components/settings-form';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { fetchDashboardMerchantContext } from '@/hooks/merchant/fetch-dashboard-merchant-context';
import type { CachedMerchant } from '@/lib/cached-data';
import { isBaciPaystackSettlementCountry } from '@/lib/checkout/payment-gateway-availability';
import { isMyCoverTestMode } from '@/lib/insurance/config';
import { getMerchantForUser } from '@/lib/merchant-server';
import { createClient } from '@/lib/supabase/server';
import { countExpiringAssurancePolicies } from '@/services/insurance-expiry-reminders';
import { AssuranceSyncCard } from './components/assurance-sync-card';

export const metadata: Metadata = {
  title: 'Settings | Baci',
  description: "Manage your store's branding, features, and configuration.",
};

async function loadFreshMerchantProfile(
  supabase: ReturnType<typeof createClient>
) {
  try {
    const context = await fetchDashboardMerchantContext(supabase);
    return { merchant: context.merchant, error: null as unknown };
  } catch (error) {
    return { merchant: null, error };
  }
}

export default async function SettingsPage() {
  const { merchant } = await getMerchantForUser();

  if (!merchant) {
    redirect('/login');
  }

  // Fetch feature settings and settings-gated profile fields server-side via
  // get_user_merchant_context() (direct table SELECT on storefront_brand_settings
  // is revoked at the DB layer so products-only staff cannot bypass redaction).
  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);
  const [featureResult, profileResult, expiringAssuranceCount] =
    await Promise.all([
      supabase
        .from('merchant_feature_settings')
        .select('blog_enabled')
        .eq('merchant_id', merchant.id)
        .maybeSingle(),
      loadFreshMerchantProfile(supabase),
      countExpiringAssurancePolicies(supabase, merchant.id),
    ]);

  if (featureResult.error) {
    console.error('Failed to fetch feature settings:', featureResult.error);
  }
  const profile =
    profileResult.merchant?.id === merchant.id ? profileResult.merchant : null;
  if (profileResult.error || !profile) {
    if (profileResult.error) {
      console.error('Failed to fetch storefront profile:', profileResult.error);
    }
    return (
      <div className="grid gap-6">
        <div className="flex items-center justify-between">
          <h1 className="text-3xl font-bold tracking-tight bg-linear-to-r from-primary via-purple-500 to-blue-600 bg-clip-text text-transparent">
            Settings ⚙️
          </h1>
        </div>
        <Card className="glass" role="alert">
          <CardHeader>
            <CardTitle>Unable to load store settings</CardTitle>
            <CardDescription>
              We could not load the latest store profile. Reload the page before
              making changes so newer settings are not overwritten.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" asChild>
              <a href="/dashboard/settings">Reload Settings</a>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const blogEnabled = featureResult.data?.blog_enabled ?? false;
  const settingsMerchant = {
    ...merchant,
    site_title: profile.site_title ?? '',
    site_tagline: profile.site_tagline ?? '',
    site_description: profile.site_description ?? '',
    registered_address: profile.registered_address ?? null,
    social_media: profile.social_media ?? undefined,
    storefront_brand_settings: profile.storefront_brand_settings ?? {},
    updated_at: profile.updated_at ?? undefined,
  };
  const showNigerianKycSettings = isBaciPaystackSettlementCountry(
    merchant.country
  );
  const subSettingsCards = [
    {
      title: 'Payment Settings',
      description:
        'Configure payment gateways, bank settlement, and transaction preferences.',
      href: '/dashboard/settings/payments' as const,
      label: 'Manage Payment Settings',
      icon: CreditCard,
      visible: true,
    },
    {
      title: 'Business Verification (KYC)',
      description:
        'Verify your identity with NIN, BVN, and CAC to enable full payment features.',
      href: '/dashboard/settings/kyc' as const,
      label: 'Manage Verification',
      icon: BadgeCheck,
      visible: showNigerianKycSettings,
    },
    {
      title: 'Tax Settings',
      description:
        'Configure VAT collection and tax identification for your store.',
      href: '/dashboard/settings/tax' as const,
      label: 'Manage Tax Settings',
      icon: Receipt,
      visible: true,
    },
    {
      title: 'Shipping Rates',
      description:
        'Set up delivery zones and rates so customers can check out anywhere.',
      href: '/dashboard/settings/shipping' as const,
      label: 'Manage Shipping Rates',
      icon: Truck,
      visible: true,
    },
    {
      title: 'Trust & Policies',
      description:
        'Configure store trust signals, support details, and policy summaries.',
      href: '/dashboard/settings/trust' as const,
      label: 'Manage Trust & Policies',
      icon: ShieldCheck,
      visible: true,
    },
    {
      title: 'Custom Email Domain',
      description:
        'Verify your domain DNS records so orders and newsletters send from your own store domain.',
      href: '/dashboard/settings/email-domain' as const,
      label: 'Manage Email Domain',
      icon: Mail,
      visible: true,
    },
    {
      title: 'Team Management',
      description:
        'Invite team members to help manage your store with role-based permissions.',
      href: '/dashboard/staff' as const,
      label: 'Manage Team Members',
      icon: Users,
      visible: true,
    },
    {
      title: 'Account Security',
      description: 'Manage your password and account security settings.',
      href: '/dashboard/settings/security' as const,
      label: 'Manage Security Settings',
      icon: Shield,
      visible: true,
    },
  ];

  return (
    <div className="grid gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight bg-linear-to-r from-primary via-purple-500 to-blue-600 bg-clip-text text-transparent">
          Settings ⚙️
        </h1>
      </div>

      {/* Main Settings Form (Branding, Features, Favicon, Hero, Social) */}
      <SettingsForm
        initialMerchant={settingsMerchant as unknown as CachedMerchant}
        initialBlogEnabled={blogEnabled}
      />

      {/* Store URL (storefront slug) rename */}
      <ChangeStoreUrl />

      {/* Navigation Cards for Sub-Settings */}
      <div className="grid gap-6">
        {subSettingsCards
          .filter((card) => card.visible)
          .map(({ title, description, href, label, icon: Icon }) => (
            <Card key={href} className="glass">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Icon className="size-5" />
                  {title}
                </CardTitle>
                <CardDescription>{description}</CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  variant="outline"
                  className="w-full justify-between"
                  asChild
                >
                  <Link href={href}>
                    <span>{label}</span>
                    <ChevronRight className="size-4" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}

        <AssuranceSyncCard
          isTestMode={isMyCoverTestMode()}
          expiringSoonCount={expiringAssuranceCount}
        />

        {/* Support & Legal */}
        <div className="mt-8 pt-8 border-t">
          <h2 className="text-lg font-semibold mb-4">Support & Legal</h2>
          <div className="grid gap-4">
            <div className="p-4 rounded-lg bg-muted/50">
              <h3 className="font-medium mb-1">We value your privacy</h3>
              <p className="text-sm text-muted-foreground">
                Data usage policies and terms of service.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
