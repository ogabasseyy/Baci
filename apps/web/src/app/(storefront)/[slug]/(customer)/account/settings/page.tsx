'use client';

import { ArrowLeft, Loader2, LogOut, Mail, Phone, User } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useCustomerAuth } from '@/contexts/customer-auth-context';
import { useCurrency } from '@/hooks/use-currency';
import { useMerchant } from '@/hooks/use-merchant-client';
import { useToast } from '@/hooks/use-toast';
import { asRoute, joinRouteBasePath } from '@/lib/routes';
import './settings-editorial.css';

export default function CustomerSettingsPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { loading: merchantLoading, basePath = '', merchant } = useMerchant();
  const {
    customer,
    isAuthenticated,
    isLoading: authLoading,
    logout,
    updateCustomer,
  } = useCustomerAuth();
  const { currencySymbol } = useCurrency();

  const [fullName, setFullName] = useState(() =>
    customer
      ? `${customer.first_name || ''} ${customer.last_name || ''}`.trim()
      : ''
  );
  const [phone, setPhone] = useState(() => customer?.phone || '');
  const [isSaving, setIsSaving] = useState(false);
  const [prevCustomer, setPrevCustomer] = useState(customer);

  // Sync form fields inline during render when the customer record changes
  // (https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes)
  if (customer !== prevCustomer) {
    setPrevCustomer(customer);
    if (customer) {
      setFullName(
        `${customer.first_name || ''} ${customer.last_name || ''}`.trim()
      );
      setPhone(customer.phone || '');
    }
  }

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!merchantLoading && !authLoading && !isAuthenticated) {
      const redirectPath = joinRouteBasePath(basePath, '/account/settings');
      const loginPath = joinRouteBasePath(basePath, '/account/login');
      router.push(
        asRoute(`${loginPath}?redirect=${encodeURIComponent(redirectPath)}`)
      );
    }
  }, [merchantLoading, authLoading, isAuthenticated, router, basePath]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);

    updateCustomer({
      first_name: fullName.split(' ')[0] || '',
      last_name: fullName.split(' ').slice(1).join(' ') || '',
      phone: phone || undefined,
    })
      .then((result) => {
        if (result.success) {
          toast({
            title: 'Settings saved',
            description: 'Your profile has been updated.',
          });
        } else {
          toast({
            title: 'Error',
            description: result.error || 'Failed to save settings',
            variant: 'destructive',
          });
        }
      })
      .catch((error) => {
        console.error('Failed to update customer settings:', error);
        toast({
          title: 'Error',
          description: 'An unexpected error occurred. Please try again.',
          variant: 'destructive',
        });
      })
      .finally(() => {
        setIsSaving(false);
      });
  };

  const handleLogout = async () => {
    try {
      await logout();
      router.push(asRoute(joinRouteBasePath(basePath, '/')));
    } catch {
      toast({
        title: 'Could not sign out',
        description: 'Please reconnect and try again.',
        variant: 'destructive',
      });
    }
  };

  if (merchantLoading || authLoading) {
    return (
      <div className="min-h-screen bg-linear-to-b from-background to-muted/20">
        <div className="oga-settings-wrap container mx-auto px-4 py-8 max-w-2xl">
          <Skeleton className="h-8 w-48 mb-8" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !customer) {
    return null;
  }

  return (
    <div className="min-h-screen bg-linear-to-b from-background to-muted/20">
      <div className="oga-settings-wrap container mx-auto max-w-2xl px-4 py-8">
        <header className="oga-settings-heading mb-8">
          <Link
            href={asRoute(joinRouteBasePath(basePath, '/account'))}
            className="oga-settings-back text-muted-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to account
          </Link>
          <h1 className="text-2xl font-bold mb-2">Account Settings</h1>
          <p className="text-muted-foreground">
            Manage your profile and preferences.
          </p>
        </header>

        <div className="oga-settings-grid space-y-6">
          {/* Profile Information */}
          <Card>
            <CardHeader>
              <h2 className="text-lg font-semibold flex items-center gap-2">
                <User
                  className="size-5 oga-settings-profile-icon"
                  aria-hidden="true"
                />
                Profile Information
              </h2>
              <CardDescription>Update your personal details</CardDescription>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={handleSave}
                className="oga-settings-form space-y-4"
              >
                <div className="grid gap-2">
                  <Label htmlFor="fullName">Full Name</Label>
                  <Input
                    id="fullName"
                    autoComplete="name"
                    placeholder="Your name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="email">Email</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                      id="email"
                      type="email"
                      aria-describedby="settings-email-note"
                      value={customer.email}
                      className="pl-10 bg-muted/50"
                      disabled
                    />
                  </div>
                  <p
                    id="settings-email-note"
                    className="text-xs text-muted-foreground"
                  >
                    Email cannot be changed. Contact support if you need to
                    update it.
                  </p>
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="phone">Phone Number</Label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                      id="phone"
                      type="tel"
                      autoComplete="tel"
                      placeholder="Your phone number"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="pl-10"
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={isSaving}
                  className="oga-settings-save"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="mr-2 size-4 animate-spin" />
                      Saving…
                    </>
                  ) : (
                    'Save Changes'
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>

          <aside
            className="oga-settings-side space-y-6"
            aria-label="Account summary and actions"
          >
            <Card>
              <CardHeader>
                <h2 className="text-lg font-semibold">Account Summary</h2>
              </CardHeader>
              <CardContent>
                <dl className="oga-settings-stats grid grid-cols-2 gap-4">
                  <div>
                    <dt className="text-sm text-muted-foreground">
                      Member Since
                    </dt>
                    <dd className="text-lg font-medium">
                      {customer.created_at
                        ? new Date(customer.created_at).toLocaleDateString(
                            undefined,
                            {
                              month: 'long',
                              year: 'numeric',
                            }
                          )
                        : 'N/A'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">
                      Total Orders
                    </dt>
                    <dd className="text-lg font-medium">
                      {customer.total_orders || 0}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">
                      Total Spent
                    </dt>
                    <dd className="text-lg font-medium">
                      {currencySymbol}
                      {(customer.total_spent || 0).toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">
                      Store Credit
                    </dt>
                    <dd className="text-lg font-medium">
                      {currencySymbol}
                      {(customer.store_credit || 0).toLocaleString()}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <h2 className="text-lg font-semibold">Sign Out</h2>
                <CardDescription>
                  Sign out of your account on this device
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  variant="outline"
                  className="oga-settings-sign-out"
                  onClick={handleLogout}
                >
                  <LogOut className="size-4 mr-2" />
                  Sign Out
                </Button>
              </CardContent>
            </Card>
            {merchant?.slug === 'ogabassey' && (
              <Card>
                <CardHeader>
                  <h2 className="text-lg font-semibold">Account Deletion</h2>
                  <CardDescription>
                    Learn how to request account deletion and what happens to
                    your data.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Button
                    variant="outline"
                    className="oga-settings-sign-out"
                    asChild
                  >
                    <Link
                      href={asRoute(
                        joinRouteBasePath(basePath, '/delete-account')
                      )}
                    >
                      View deletion instructions
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
