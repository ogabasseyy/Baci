import { cookies } from 'next/headers';
import { getMerchantForUser } from '@/lib/merchant-server';
import { sanitizeErrorMessage } from '@/lib/sanitize-error-message';
import { createClient } from '@/lib/supabase/server';
import { countExpiringAssurancePolicies } from '@/services/insurance-expiry-reminders';
import {
  getDashboardMetrics,
  getMonthlyChartData,
  getRecentSales,
} from './actions';
import DashboardClientPage from './client-page';

// Configuration constants
const RECENT_SALES_LIMIT = 5;

export async function DashboardData() {
  const { merchant } = await getMerchantForUser();

  if (!merchant) {
    return <DashboardClientPage />;
  }

  const supabase = createClient(await cookies());

  // Use Promise.allSettled to handle partial failures gracefully
  const [
    metricsResult,
    recentSalesResult,
    chartDataResult,
    expiringAssuranceResult,
  ] = await Promise.allSettled([
    getDashboardMetrics(merchant.id),
    getRecentSales(merchant.id, RECENT_SALES_LIMIT),
    getMonthlyChartData(merchant.id),
    countExpiringAssurancePolicies(supabase, merchant.id),
  ]);

  const metrics =
    metricsResult.status === 'fulfilled' ? metricsResult.value : null;
  const recentSales =
    recentSalesResult.status === 'fulfilled' ? recentSalesResult.value : [];
  const monthlyChartData =
    chartDataResult.status === 'fulfilled' ? chartDataResult.value : [];
  const expiringAssuranceCount =
    expiringAssuranceResult.status === 'fulfilled'
      ? expiringAssuranceResult.value
      : 0;

  // Log any errors for debugging with sanitized output
  if (metricsResult.status === 'rejected') {
    console.error(
      'Failed to fetch dashboard metrics:',
      sanitizeErrorMessage(metricsResult.reason)
    );
  }
  if (recentSalesResult.status === 'rejected') {
    console.error(
      'Failed to fetch recent sales:',
      sanitizeErrorMessage(recentSalesResult.reason)
    );
  }
  if (chartDataResult.status === 'rejected') {
    console.error(
      'Failed to fetch chart data:',
      sanitizeErrorMessage(chartDataResult.reason)
    );
  }
  return (
    <DashboardClientPage
      initialMetrics={metrics ?? undefined}
      initialRecentSales={recentSales}
      initialChartData={monthlyChartData}
      initialExpiringAssuranceCount={expiringAssuranceCount}
    />
  );
}
