import { LogOut } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from '@/components/ui/card';
import { asRoute, joinRouteBasePath } from '@/lib/routes';

interface AccountSettingsCustomerSummary {
  created_at?: string | null;
  store_credit?: number | null;
  total_orders?: number | null;
  total_spent?: number | null;
}

interface AccountSettingsSidebarProps {
  basePath: string;
  currencySymbol: string;
  customer: AccountSettingsCustomerSummary;
  isOgabassey: boolean;
  onLogout: () => void;
}

export function AccountSettingsSidebar({
  basePath,
  currencySymbol,
  customer,
  isOgabassey,
  onLogout,
}: AccountSettingsSidebarProps) {
  return (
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
              <dt className="text-sm text-muted-foreground">Member Since</dt>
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
              <dt className="text-sm text-muted-foreground">Total Orders</dt>
              <dd className="text-lg font-medium">
                {customer.total_orders || 0}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">Total Spent</dt>
              <dd className="text-lg font-medium">
                {currencySymbol}
                {(customer.total_spent || 0).toLocaleString()}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">Store Credit</dt>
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
            onClick={onLogout}
          >
            <LogOut className="size-4 mr-2" />
            Sign Out
          </Button>
        </CardContent>
      </Card>
      {isOgabassey && (
        <Card>
          <CardHeader>
            <h2 className="text-lg font-semibold">Account Deletion</h2>
            <CardDescription>
              Learn how to request account deletion and what happens to your
              data.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" className="oga-settings-sign-out" asChild>
              <Link
                href={asRoute(joinRouteBasePath(basePath, '/delete-account'))}
              >
                View deletion instructions
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}
    </aside>
  );
}
