import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getMerchantForUserMock = vi.fn();
const redirectMock = vi.fn();
const loadDomain = vi.fn();

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }));
vi.mock('@/lib/merchant-email-domain-access', () => ({
  resolveMerchantForEmailDomain: async () => ({ merchantId: 'm-1' }),
  emailDomainGate: () => null,
}));
vi.mock('@/lib/merchant-email-domain-read', () => ({
  getMerchantEmailDomain: (...args: unknown[]) => loadDomain(...args),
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

vi.mock('./email-domain-manager', () => ({
  EmailDomainManager: ({
    initialConfig,
  }: {
    initialConfig?: { domain: string };
  }) => <div data-testid="email-domain-manager">{initialConfig?.domain}</div>,
}));

import EmailDomainSettingsPage from './page';

describe('EmailDomainSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redirects to /login when merchant is missing', async () => {
    getMerchantForUserMock.mockResolvedValue({ merchant: null });
    redirectMock.mockImplementation(() => {
      throw new Error('REDIRECT');
    });

    await expect(EmailDomainSettingsPage()).rejects.toThrow('REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith('/login');
  });

  it('renders the Custom Email Domain settings page for authenticated merchants', async () => {
    getMerchantForUserMock.mockResolvedValue({ merchant: { id: 'm-1' } });
    loadDomain.mockResolvedValue({ domain: 'shop.example.com' });
    const element = await EmailDomainSettingsPage();
    render(element);

    expect(screen.getByText('Custom Email Domain')).toBeInTheDocument();
    expect(screen.getByTestId('email-domain-manager')).toHaveTextContent(
      'shop.example.com'
    );
  });
});
