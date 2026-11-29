import {
  ArrowRight,
  CreditCard,
  MessageCircle,
  PackagePlus,
  TrendingUp,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { BentoCard } from '@/components/ui/bento-card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatPrice } from '@/lib/currency-utils';
import { buildStoreShareLinks } from '@/lib/store-share-links';
import { cn } from '@/lib/utils';
import type { MonthlyChartData, RecentSale } from './actions';
import { dashboardChartConfig } from './dashboard-page-chart-config';

const RevenueBarChart = dynamic(
  () =>
    import('@/components/dashboard/dashboard-charts').then(
      (mod) => mod.RevenueBarChart
    ),
  {
    ssr: false,
    loading: () => <Skeleton className="h-full w-full min-h-[400px]" />,
  }
);

interface DashboardPagePerformanceProps {
  businessName?: string | null;
  country: string | null;
  customDomain?: string | null;
  isPublished?: boolean | null;
  monthlyChartData: MonthlyChartData[];
  recentSales: RecentSale[];
  slug?: string | null;
  totalOrders?: number;
}

export function DashboardPagePerformance({
  businessName,
  country,
  customDomain,
  isPublished,
  monthlyChartData,
  recentSales,
  slug,
  totalOrders = 0,
}: DashboardPagePerformanceProps) {
  const shareLinks = isPublished
    ? buildStoreShareLinks(slug, businessName, customDomain)
    : null;
  const hasUnpaidOrders = totalOrders > 0;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
      <div
        className="col-span-1 md:col-span-2 lg:col-span-3 row-span-2 animate-in fade-in slide-in-from-bottom-4 duration-500"
        style={{ animationFillMode: 'both', animationDelay: '0.5s' }}
      >
        <BentoCard
          title="Revenue Overview"
          icon={TrendingUp}
          className="h-full min-h-[300px] md:min-h-[400px]"
        >
          <div className="h-full w-full pt-4">
            <RevenueBarChart
              data={monthlyChartData}
              config={dashboardChartConfig}
              country={country}
            />
          </div>
        </BentoCard>
      </div>

      <div
        className="col-span-1 md:col-span-2 lg:col-span-1 row-span-2 animate-in fade-in slide-in-from-bottom-4 duration-500"
        style={{ animationFillMode: 'both', animationDelay: '0.6s' }}
      >
        <BentoCard
          title="Recent Sales"
          icon={CreditCard}
          className="h-full overflow-hidden"
        >
          <div className="space-y-3 mt-2">
            {recentSales.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-5 text-center">
                <p className="font-medium text-sm">No paid sales yet</p>
                {hasUnpaidOrders ? (
                  <>
                    <p className="text-muted-foreground text-xs">
                      You have orders awaiting payment or confirmation. Review
                      them in Orders.
                    </p>
                    <div className="flex w-full flex-col gap-2">
                      <Button asChild size="sm" variant="default">
                        <Link href="/dashboard/orders">
                          View orders
                          <ArrowRight className="ml-1.5 size-3.5" />
                        </Link>
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-muted-foreground text-xs">
                      {shareLinks
                        ? 'Share your store link on WhatsApp or add products to get your first paid sale.'
                        : 'Publish your store and add products to start taking orders.'}
                    </p>
                    <div className="flex w-full flex-col gap-2">
                      {shareLinks && (
                        <Button asChild size="sm" variant="default">
                          <a
                            href={shareLinks.whatsappShareUrl}
                            rel="noopener noreferrer"
                            target="_blank"
                          >
                            <MessageCircle className="mr-1.5 size-3.5" />
                            Share on WhatsApp
                          </a>
                        </Button>
                      )}
                      <Button asChild size="sm" variant="outline">
                        <Link href="/dashboard/products/add">
                          <PackagePlus className="mr-1.5 size-3.5" />
                          Add product
                        </Link>
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <>
                {recentSales.map((sale) => (
                  <div
                    key={sale.id}
                    className="flex items-center gap-3 p-3 rounded-xl bg-white/5 hover:bg-white/10 transition-colors overflow-hidden"
                  >
                    <div className="size-9 rounded-full bg-primary/10 flex items-center justify-center text-xs font-medium text-primary shrink-0">
                      {sale.name.charAt(0)}
                    </div>
                    <div className="flex-1 min-w-0 space-y-0.5">
                      <p className="text-sm font-medium leading-none truncate">
                        {sale.name}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        {sale.email}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-sm font-medium whitespace-nowrap">
                        +{formatPrice(sale.amount, country)}
                      </p>
                      <p
                        className={cn(
                          'text-[10px] font-medium',
                          sale.status === 'Completed'
                            ? 'text-green-500'
                            : sale.status === 'Processing'
                              ? 'text-blue-500'
                              : 'text-red-500'
                        )}
                      >
                        {sale.status}
                      </p>
                    </div>
                  </div>
                ))}
                <Button
                  variant="ghost"
                  className="w-full text-xs text-muted-foreground hover:text-foreground"
                >
                  View All Transactions <ArrowRight className="ml-1 size-3" />
                </Button>
              </>
            )}
          </div>
        </BentoCard>
      </div>
    </div>
  );
}
