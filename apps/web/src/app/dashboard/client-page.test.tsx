import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardMetrics, MonthlyChartData } from './actions';
import DashboardClientPage from './client-page';

const {
  mockRefresh,
  mockSetupChecklist,
  mockStoreBuildStatusCard,
  mockUseMerchant,
} = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockSetupChecklist: vi.fn(),
  mockStoreBuildStatusCard: vi.fn(),
  mockUseMerchant: vi.fn(),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/dynamic', () => ({
  default: () =>
    function DynamicChartStub() {
      return <div data-testid="dashboard-chart" />;
    },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

vi.mock('@/components/dashboard/setup-checklist', () => ({
  SetupChecklist: (props: { dismissible?: boolean; merchantId?: string }) => {
    mockSetupChecklist(props);
    return <div data-testid="setup-checklist" />;
  },
}));

vi.mock('@/components/dashboard/store-build-status-card', () => ({
  StoreBuildStatusCard: (props: { merchantId?: string }) => {
    mockStoreBuildStatusCard(props);
    return <div data-testid="store-build-status-card" />;
  },
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: mockUseMerchant,
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const metrics: DashboardMetrics = {
  activeNow: { change: 0, value: 7 },
  aov: 12500,
  customers: { change: 12, value: 9 },
  fulfillmentRate: 80,
  orders: { change: 20, value: 5 },
  revenue: { change: 15, value: 75000 },
};

const chartData: MonthlyChartData[] = [
  { month: 'May', orders: 5, profit: 25000, revenue: 75000 },
];

describe('DashboardClientPage', () => {
  beforeEach(() => {
    mockRefresh.mockClear();
    mockSetupChecklist.mockClear();
    mockStoreBuildStatusCard.mockClear();
    mockUseMerchant.mockReturnValue({
      merchant: {
        business_name: 'Demo Store',
        country: 'NG',
        id: 'merchant-1',
        is_published: true,
        slug: 'demo-store',
      },
      reloadMerchant: vi.fn(),
    });
  });

  it('does not mount merchant-scoped readiness cards before merchant resolution', async () => {
    mockUseMerchant.mockReturnValue({
      merchant: undefined,
      reloadMerchant: vi.fn(),
    });

    render(
      <DashboardClientPage
        initialChartData={chartData}
        initialMetrics={metrics}
        initialRecentSales={[]}
      />
    );

    await screen.findByRole('heading', { name: 'Dashboard' });

    expect(screen.queryByTestId('setup-checklist')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('store-build-status-card')
    ).not.toBeInTheDocument();
  });

  it('passes the selected merchant ID to the setup checklist', async () => {
    render(
      <DashboardClientPage
        initialChartData={chartData}
        initialMetrics={metrics}
        initialRecentSales={[]}
      />
    );

    await screen.findByTestId('setup-checklist');

    expect(mockSetupChecklist).toHaveBeenCalledWith({
      dismissible: true,
      merchantId: 'merchant-1',
      onPublish: expect.any(Function),
    });
  });

  it('passes the selected merchant ID to store build status actions', async () => {
    render(
      <DashboardClientPage
        initialChartData={chartData}
        initialMetrics={metrics}
        initialRecentSales={[]}
      />
    );

    await screen.findByTestId('store-build-status-card');

    expect(mockStoreBuildStatusCard).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
    });
  });

  it('labels paid 30-day dashboard metrics as period-scoped values', async () => {
    render(
      <DashboardClientPage
        initialChartData={chartData}
        initialMetrics={metrics}
        initialRecentSales={[]}
      />
    );

    expect(await screen.findByText('30-Day Paid Revenue')).toBeInTheDocument();
    expect(screen.getByText('30-Day Paid Orders')).toBeInTheDocument();
    expect(screen.getByText('30-Day Customers')).toBeInTheDocument();
    expect(screen.getByTitle('30-Day Paid Orders')).toHaveTextContent(
      '30D Paid'
    );
    expect(screen.getByTitle('30-Day Customers')).toHaveTextContent('30D New');
    expect(screen.queryByText('Total Revenue')).not.toBeInTheDocument();
    expect(screen.queryByText('Active Orders')).not.toBeInTheDocument();
    expect(screen.queryByText('New')).not.toBeInTheDocument();
  });

  it('preserves the launch sheet on checklist publish and reloads merchant when closed', async () => {
    const reloadMerchant = vi.fn();
    mockUseMerchant.mockReturnValue({
      merchant: {
        business_name: 'Demo Store',
        country: 'NG',
        id: 'merchant-1',
        is_published: false,
        slug: 'demo-store',
      },
      reloadMerchant,
    });

    render(
      <DashboardClientPage
        initialChartData={chartData}
        initialMetrics={metrics}
        initialRecentSales={[]}
      />
    );

    await screen.findByTestId('setup-checklist');
    const onPublish = mockSetupChecklist.mock.calls.at(-1)?.[0]?.onPublish as
      | (() => void)
      | undefined;

    act(() => {
      onPublish?.();
    });

    expect(reloadMerchant).not.toHaveBeenCalled();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText('Share your store to get your first order')
    ).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(reloadMerchant).toHaveBeenCalledTimes(1);
  });

  it('closes the launch sheet when the active merchant changes', async () => {
    const reloadMerchant = vi.fn();
    mockUseMerchant.mockReturnValue({
      merchant: {
        business_name: 'Demo Store',
        country: 'NG',
        id: 'merchant-1',
        is_published: true,
        slug: 'demo-store',
      },
      reloadMerchant,
    });

    const { rerender } = render(
      <DashboardClientPage
        initialChartData={chartData}
        initialMetrics={metrics}
        initialRecentSales={[]}
      />
    );

    await screen.findByTestId('setup-checklist');
    const onPublish = mockSetupChecklist.mock.calls.at(-1)?.[0]?.onPublish as
      | (() => void)
      | undefined;

    act(() => {
      onPublish?.();
    });

    expect(reloadMerchant).not.toHaveBeenCalled();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText('Share your store to get your first order')
    ).toBeVisible();

    mockUseMerchant.mockReturnValue({
      merchant: {
        business_name: 'Unpublished Store',
        country: 'NG',
        id: 'merchant-2',
        is_published: false,
        slug: 'unpublished-store',
      },
      reloadMerchant: vi.fn(),
    });

    rerender(
      <DashboardClientPage
        initialChartData={chartData}
        initialMetrics={metrics}
        initialRecentSales={[]}
      />
    );

    expect(
      screen.queryByText('Share your store to get your first order')
    ).not.toBeInTheDocument();
  });
});
