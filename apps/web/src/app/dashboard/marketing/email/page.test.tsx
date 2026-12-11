import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getMerchantForUserMock = vi.fn();
const redirectMock = vi.fn();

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
  EmailCampaignsClient: () => <div data-testid="email-campaigns-client" />,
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
    const element = await MarketingEmailPage();
    render(element);

    expect(screen.getByText('Email Campaigns')).toBeInTheDocument();
    expect(screen.getByTestId('email-campaigns-client')).toBeInTheDocument();
  });
});
