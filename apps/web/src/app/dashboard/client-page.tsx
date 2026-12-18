'use client';

import { ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { StoreLaunchSheet } from '@/components/dashboard/store-launch-sheet';
import { useMerchant } from '@/hooks/use-merchant-client';
import { useToast } from '@/hooks/use-toast';
import {
  type DashboardMetrics,
  getDashboardMetrics,
  getMonthlyChartData,
  getRecentSales,
  type MonthlyChartData,
  type RecentSale,
} from './actions';
import { DashboardPageHeader } from './dashboard-page-header';
import { DashboardPageInsights } from './dashboard-page-insights';
import { DashboardPageMetrics } from './dashboard-page-metrics';
import { DashboardPageMobileOverview } from './dashboard-page-mobile-overview';
import { DashboardPagePerformance } from './dashboard-page-performance';
import { DashboardPageReadiness } from './dashboard-page-readiness';
import { useDashboardPublishToggle } from './use-dashboard-publish-toggle';

interface DashboardClientPageProps {
  initialMetrics?: DashboardMetrics;
  initialRecentSales?: RecentSale[];
  initialChartData?: MonthlyChartData[];
  initialExpiringAssuranceCount?: number;
}

const emptyDashboardMetrics: DashboardMetrics = {
  revenue: { value: 0, change: 0 },
  customers: { value: 0, change: 0 },
  orders: { value: 0, change: 0 },
  activeNow: { value: 0, change: 0 },
  fulfillmentRate: 0,
  aov: 0,
};

// biome-ignore lint/suspicious/noEmptyBlockStatements: intentional noop subscription
const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

function useIsMounted() {
  return useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot
  );
}

export default function DashboardClientPage({
  initialMetrics,
  initialRecentSales,
  initialChartData,
  initialExpiringAssuranceCount = 0,
}: DashboardClientPageProps) {
  const { merchant, reloadMerchant } = useMerchant();
  const router = useRouter();
  const { toast } = useToast();
  const mounted = useIsMounted();
  const merchantId = merchant?.id ?? null;
  const [prevMerchantId, setPrevMerchantId] = useState<string | null>(
    merchantId
  );
  const [isLaunchSheetOpen, setIsLaunchSheetOpen] = useState(false);
  const [locallyPublishedMerchantId, setLocallyPublishedMerchantId] = useState<
    string | null
  >(null);
  const [pendingMerchantReload, setPendingMerchantReload] = useState(false);

  if (prevMerchantId !== merchantId) {
    setPrevMerchantId(merchantId);
    if (isLaunchSheetOpen) {
      setIsLaunchSheetOpen(false);
    }
    if (locallyPublishedMerchantId !== null) {
      setLocallyPublishedMerchantId(null);
    }
    if (pendingMerchantReload) {
      setPendingMerchantReload(false);
    }
  }

  const effectiveIsPublished =
    Boolean(merchant?.is_published) ||
    (Boolean(merchantId) && locallyPublishedMerchantId === merchantId);

  const handleLaunchSheetOpenChange = (open: boolean) => {
    setIsLaunchSheetOpen(open);
    if (!open && pendingMerchantReload) {
      setPendingMerchantReload(false);
      reloadMerchant();
    }
  };

  const { isPublishing, togglePublish } = useDashboardPublishToggle({
    isPublished: effectiveIsPublished,
    merchantId: merchant?.id,
    onPublished: () => {
      setIsLaunchSheetOpen(true);
      if (merchantId) {
        setLocallyPublishedMerchantId(merchantId);
      }
      setPendingMerchantReload(true);
    },
    onUnpublished: () => {
      setLocallyPublishedMerchantId(null);
      setPendingMerchantReload(false);
      reloadMerchant();
    },
    refresh: router.refresh,
    reloadMerchant,
    toast,
  });
  const [dashboardData, setDashboardData] = useState<DashboardMetrics>(
    initialMetrics ?? emptyDashboardMetrics
  );
  const [recentSales, setRecentSales] = useState<RecentSale[]>(
    initialRecentSales ?? []
  );
  const [monthlyChartData, setMonthlyChartData] = useState<MonthlyChartData[]>(
    initialChartData ?? []
  );

  useEffect(() => {
    if (initialMetrics && initialRecentSales && initialChartData) return;
    if (!merchant?.id) return;

    Promise.all([
      getDashboardMetrics(merchant.id),
      getRecentSales(merchant.id, 5),
      getMonthlyChartData(merchant.id),
    ])
      .then(([metrics, sales, chartData]) => {
        setDashboardData(metrics);
        setRecentSales(sales);
        setMonthlyChartData(chartData);
      })
      .catch((error) => {
        console.error('Failed to load dashboard data:', error);
      });
  }, [merchant?.id, initialMetrics, initialRecentSales, initialChartData]);

  if (!mounted) return null;

  return (
    <div className="space-y-6 p-3 md:p-6 pb-24 md:pb-8 overflow-x-hidden">
      <DashboardPageHeader
        businessName={merchant?.business_name}
        isPublished={effectiveIsPublished}
        isPublishing={isPublishing}
        onPublishToggle={togglePublish}
        slug={merchant?.slug}
      />
      <DashboardPageReadiness
        businessName={merchant?.business_name}
        businessType={merchant?.business_type}
        country={merchant?.country}
        merchantId={merchant?.id}
        onStorePublished={() => {
          setIsLaunchSheetOpen(true);
          if (merchantId) {
            setLocallyPublishedMerchantId(merchantId);
          }
          setPendingMerchantReload(true);
          router.refresh();
        }}
      />
      {initialExpiringAssuranceCount > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="size-4 shrink-0 text-amber-700" />
            <span>
              <strong>{initialExpiringAssuranceCount}</strong> Ogabassey
              Assurance policy
              {initialExpiringAssuranceCount === 1 ? ' is' : 's are'} expiring
              within 30 days.
            </span>
          </div>
          <Link
            href="/dashboard/settings"
            className="font-semibold underline underline-offset-4 hover:text-amber-800"
          >
            Send Expiry Reminders →
          </Link>
        </div>
      )}
      <StoreLaunchSheet
        businessName={merchant?.business_name}
        customDomain={merchant?.custom_domain}
        onOpenChange={handleLaunchSheetOpenChange}
        open={isLaunchSheetOpen}
        slug={merchant?.slug}
      />
      <DashboardPageInsights
        businessName={merchant?.business_name}
        dashboardData={dashboardData}
        isPublished={effectiveIsPublished}
        slug={merchant?.slug}
      />
      <DashboardPageMobileOverview
        country={merchant?.country ?? null}
        dashboardData={dashboardData}
      />
      <DashboardPageMetrics
        country={merchant?.country ?? null}
        dashboardData={dashboardData}
        monthlyChartData={monthlyChartData}
      />
      <DashboardPagePerformance
        businessName={merchant?.business_name}
        country={merchant?.country ?? null}
        customDomain={merchant?.custom_domain}
        isPublished={effectiveIsPublished}
        monthlyChartData={monthlyChartData}
        recentSales={recentSales}
        slug={merchant?.slug}
        totalOrders={dashboardData.orders.value}
      />
    </div>
  );
}
