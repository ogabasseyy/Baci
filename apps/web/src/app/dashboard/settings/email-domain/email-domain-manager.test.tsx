import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmailDomainManager } from './email-domain-manager';

const fetchWithCsrfMock = vi.fn();

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => fetchWithCsrfMock(...args),
}));

const pendingDomain = {
  domain: 'ogabassey.com',
  senderLocalPart: 'orders',
  status: 'pending' as const,
  enabled: false,
  records: [
    {
      type: 'TXT' as const,
      host: 'zepto._domainkey.ogabassey.com',
      value: 'k=rsa; p=MIGfMA0',
    },
    {
      type: 'CNAME' as const,
      host: 'bounce.ogabassey.com',
      value: 'bounce.zeptomail.com',
    },
  ],
};

const verifiedDomain = {
  ...pendingDomain,
  status: 'verified' as const,
};

describe('EmailDomainManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('registers a custom domain when none is configured', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ domain: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    fetchWithCsrfMock.mockResolvedValue(
      new Response(JSON.stringify({ domain: pendingDomain }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    render(<EmailDomainManager />);

    const input = await screen.findByLabelText(/storefront domain/i);
    fireEvent.change(input, { target: { value: 'Ogabassey.com' } });
    fireEvent.click(screen.getByRole('button', { name: /register domain/i }));

    await waitFor(() => {
      expect(fetchWithCsrfMock).toHaveBeenCalledWith(
        '/api/merchant/email-domain',
        {
          method: 'POST',
          body: JSON.stringify({ domain: 'ogabassey.com' }),
        }
      );
    });

    expect(await screen.findByText('ogabassey.com')).toBeInTheDocument();
    expect(
      screen.getByText('zepto._domainkey.ogabassey.com')
    ).toBeInTheDocument();
  });

  it('verifies DNS records and toggles custom domain sending once verified', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ domain: pendingDomain }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    fetchWithCsrfMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ domain: verifiedDomain }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ domain: { ...verifiedDomain, enabled: true } }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      );

    render(<EmailDomainManager />);

    expect(await screen.findByText('Pending DNS')).toBeInTheDocument();
    const toggle = screen.getByRole('switch', {
      name: /enable custom domain sending/i,
    });
    expect(toggle).toBeDisabled();

    fireEvent.click(
      screen.getByRole('button', { name: /verify dns records/i })
    );

    await waitFor(() => {
      expect(fetchWithCsrfMock).toHaveBeenCalledWith(
        '/api/merchant/email-domain/verify',
        { method: 'POST' }
      );
    });

    expect(await screen.findByText('Verified')).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: /enable custom domain sending/i })
    ).not.toBeDisabled();

    fireEvent.click(
      screen.getByRole('switch', { name: /enable custom domain sending/i })
    );

    await waitFor(() => {
      expect(fetchWithCsrfMock).toHaveBeenCalledWith(
        '/api/merchant/email-domain',
        {
          method: 'PATCH',
          body: JSON.stringify({ enabled: true }),
        }
      );
    });
  });

  it('blocks enabling while a verification request is in flight', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ domain: verifiedDomain }))
    );
    let finish: (response: Response) => void = () => undefined;
    fetchWithCsrfMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        finish = resolve;
      })
    );
    render(<EmailDomainManager />);
    fireEvent.click(
      await screen.findByRole('button', { name: /verify dns records/i })
    );
    expect(
      screen.getByRole('switch', { name: /enable custom domain sending/i })
    ).toBeDisabled();
    finish(Response.json({ domain: verifiedDomain }));
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: /enable custom domain sending/i })
      ).toBeEnabled()
    );
  });

  it('shows API errors when loading fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    render(<EmailDomainManager />);

    expect(
      await screen.findByText(/unable to load email domain/i)
    ).toBeInTheDocument();
    expect(screen.getByText('Upstream unavailable')).toBeInTheDocument();
  });
});
