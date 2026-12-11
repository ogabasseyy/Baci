import { render, screen } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({
  cookies: vi.fn(),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: PropsWithChildren<{ href: string }>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/lib/merchant-server', () => ({
  getMerchantForUser: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: () => ({
    merchant: { id: 'merchant-1', slug: 'ogabassey' },
    reloadMerchant: vi.fn(),
  }),
}));

vi.mock('@/app/dashboard/settings/components/settings-form', () => ({
  SettingsForm: ({
    initialMerchant,
  }: {
    initialMerchant: {
      site_description: string;
      site_title?: string;
      site_tagline?: string;
      storefront_brand_settings?: Record<string, unknown>;
    };
  }) => (
    <div
      data-testid="settings-form"
      data-description={initialMerchant.site_description}
      data-title={initialMerchant.site_title ?? ''}
      data-tagline={initialMerchant.site_tagline ?? ''}
      data-brand-settings={JSON.stringify(
        initialMerchant.storefront_brand_settings ?? {}
      )}
    />
  ),
}));

import { cookies } from 'next/headers';
import { getMerchantForUser } from '@/lib/merchant-server';
import { createClient } from '@/lib/supabase/server';
import SettingsPage from './page';

function createQueryMock(
  data: Record<string, unknown> | null,
  error: { message: string } | null = null
) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.maybeSingle.mockResolvedValue({
    data,
    error,
  });
  return query;
}

function createSettingsClientMock(
  profileData: Record<string, unknown> | null = {
    id: 'merchant-1',
    site_description: '',
  },
  profileError: { message: string } | null = null
) {
  const featureQuery = createQueryMock({ blog_enabled: false });
  const rpc = vi.fn().mockResolvedValue({
    data: profileData
      ? {
          merchant: { id: 'merchant-1', ...profileData },
          primaryDomain: null,
          staffAccess: {
            isStaff: false,
            isOwner: true,
            role: null,
            permissions: { full_access: { all: true } },
          },
        }
      : null,
    error: profileError,
  });
  return {
    from: vi.fn((table: string) => {
      if (table === 'merchants') {
        throw new Error('Must not query merchants table directly');
      }
      return featureQuery;
    }),
    rpc,
  };
}

describe('dashboard settings page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(cookies).mockResolvedValue({} as never);
  });

  it('renders the trust and policies navigation card', async () => {
    vi.mocked(getMerchantForUser).mockResolvedValue({
      merchant: { id: 'merchant-1', country: 'NG' },
    } as never);
    vi.mocked(createClient).mockReturnValue(
      createSettingsClientMock() as never
    );

    render(await SettingsPage());

    expect(screen.getByTestId('settings-form')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /manage trust & policies/i })
    ).toHaveAttribute('href', '/dashboard/settings/trust');
    expect(
      screen.getByRole('link', { name: /manage verification/i })
    ).toHaveAttribute('href', '/dashboard/settings/kyc');
    expect(
      screen.getByRole('link', { name: /manage shipping rates/i })
    ).toHaveAttribute('href', '/dashboard/settings/shipping');
    expect(
      screen.getByRole('link', { name: /manage email domain/i })
    ).toHaveAttribute('href', '/dashboard/settings/email-domain');
  });

  it('hides Nigerian KYC settings for India merchants', async () => {
    vi.mocked(getMerchantForUser).mockResolvedValue({
      merchant: { id: 'merchant-1', country: 'IN' },
    } as never);
    vi.mocked(createClient).mockReturnValue(
      createSettingsClientMock() as never
    );

    render(await SettingsPage());

    expect(
      screen.queryByRole('link', { name: /manage verification/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/business verification/i)
    ).not.toBeInTheDocument();
  });

  it('loads storefront title, tagline, description, and brand settings into the settings form', async () => {
    vi.mocked(getMerchantForUser).mockResolvedValue({
      merchant: { id: 'merchant-1', country: 'NG' },
    } as never);
    const client = createSettingsClientMock({
      site_description: 'Existing authored description',
      site_title: 'Store — Gadgets & Repairs',
      site_tagline: 'Fast nationwide delivery',
      storefront_brand_settings: {
        seo_title_separator: '—',
        allow_agent_discovery: true,
      },
    });
    vi.mocked(createClient).mockReturnValue(client as never);

    render(await SettingsPage());

    expect(client.rpc).toHaveBeenCalledWith('get_user_merchant_context');
    expect(client.from).not.toHaveBeenCalledWith('merchants');
    const form = screen.getByTestId('settings-form');
    expect(form).toHaveAttribute(
      'data-description',
      'Existing authored description'
    );
    expect(form).toHaveAttribute('data-title', 'Store — Gadgets & Repairs');
    expect(form).toHaveAttribute('data-tagline', 'Fast nationwide delivery');
    expect(form).toHaveAttribute(
      'data-brand-settings',
      JSON.stringify({
        seo_title_separator: '—',
        allow_agent_discovery: true,
      })
    );
  });

  it('fails closed instead of rendering a stale settings form when profile fetch errors', async () => {
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    vi.mocked(getMerchantForUser).mockResolvedValue({
      merchant: {
        id: 'merchant-1',
        country: 'NG',
        storefront_brand_settings: { assistant_name: 'Stale Assistant' },
      },
    } as never);
    vi.mocked(createClient).mockReturnValue(
      createSettingsClientMock(null, { message: 'db timeout' }) as never
    );

    try {
      render(await SettingsPage());

      expect(screen.queryByTestId('settings-form')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        /unable to load store settings/i
      );
      expect(
        screen.getByRole('link', { name: /reload settings/i })
      ).toHaveAttribute('href', '/dashboard/settings');
    } finally {
      errorSpy.mockRestore();
    }
  });
});
