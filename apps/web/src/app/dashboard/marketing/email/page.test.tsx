import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getMerchantForUserMock = vi.fn();
const redirectMock = vi.fn();
const loadDashboard = vi.fn();

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }));
vi.mock('@/lib/api-auth', () => ({
  getUserAccess: async () => ({ merchantId: 'm-1' }),
  hasPermission: () => true,
}));
vi.mock('@/lib/aws-ses/email-campaign-dashboard', () => ({
  loadEmailCampaignDashboard: (...args: unknown[]) => loadDashboard(...args),
}));

vi.mock('@/lib/merchant-server', () => ({
  getMerchantForUser: () => getMerchantForUserMock(),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));

vi.mock('next/navigation', () => ({
  redirect: (...args: unknown[]) => redirectMock(...args),
}));

vi.mock('./email-campaigns-client', () => ({
  EmailCampaignsClient: ({
    initialState,
  }: {
    initialState?: { campaignCount: number };
  }) => (
    <div data-testid="email-campaigns-client">
      {initialState?.campaignCount}
    </div>
  ),
}));

import MarketingEmailPage from './page';

describe('MarketingEmailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redirects to /login when merchant is missing', async () => {
    getMerchantForUserMock.mockResolvedValue({ merchant: null });
    redirectMock.mockImplementation(() => {
      throw new Error('REDIRECT');
    });

    await expect(MarketingEmailPage()).rejects.toThrow('REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith('/login');
  });

  it('renders the Email Campaigns page for authenticated merchants', async () => {
    getMerchantForUserMock.mockResolvedValue({ merchant: { id: 'm-1' } });
    loadDashboard.mockResolvedValue({ campaignCount: 7 });
    const element = await MarketingEmailPage();
    render(element);

    expect(screen.getByText('Email Campaigns')).toBeInTheDocument();
    expect(screen.getByTestId('email-campaigns-client')).toHaveTextContent('7');
  });
});
