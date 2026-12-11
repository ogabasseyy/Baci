import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmailCampaignsClient } from './email-campaigns-client';

const fetchWithCsrfMock = vi.fn();

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => fetchWithCsrfMock(...args),
}));

const initialPayload = {
  sesConfigured: false,
  tenant: null,
  campaigns: [
    {
      id: 'camp-1',
      name: 'Santa Launch',
      subject: 'Santa is LIVE!',
      segment: 'recent_buyers_2026',
      status: 'draft',
      total_recipients: 0,
      sent_count: 0,
      delivered_count: 0,
      bounce_count: 0,
      complaint_count: 0,
    },
  ],
  santaPresets: [
    {
      id: 'santa-2026-vip-warmup',
      label: '1. VIP Warm-Up (Dec 10–12)',
      segment: 'recent_buyers_2026',
    },
  ],
};

describe('EmailCampaignsClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(initialPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders SES setup notice, Santa presets, and stages a preset draft', async () => {
    fetchWithCsrfMock.mockResolvedValue(
      new Response(JSON.stringify({ campaign: { id: 'camp-2' } }), {
        status: 201,
      })
    );

    render(<EmailCampaignsClient />);

    expect(
      await screen.findByText(/aws ses credentials are not configured yet/i)
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: '1. VIP Warm-Up (Dec 10–12)' })
    );

    await waitFor(() => {
      expect(fetchWithCsrfMock).toHaveBeenCalledWith(
        '/api/merchant/email-campaigns',
        {
          method: 'POST',
          body: JSON.stringify({ presetId: 'santa-2026-vip-warmup' }),
        }
      );
    });
  });

  it('dispatches a test email for a staged campaign', async () => {
    fetchWithCsrfMock.mockResolvedValue(
      new Response(JSON.stringify({ summary: { mode: 'test', sent: 1 } }), {
        status: 200,
      })
    );

    render(<EmailCampaignsClient />);

    const input = await screen.findByLabelText(/test email for santa launch/i);
    fireEvent.change(input, { target: { value: 'boss@ogabassey.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send Test' }));

    await waitFor(() => {
      expect(fetchWithCsrfMock).toHaveBeenCalledWith(
        '/api/merchant/email-campaigns/camp-1/send',
        {
          method: 'POST',
          body: JSON.stringify({ testEmail: 'boss@ogabassey.com' }),
        }
      );
    });
  });

  it('keeps a successful send visible if refreshing the campaign list fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(initialPayload))
        .mockResolvedValueOnce(
          Response.json({ error: 'Refresh unavailable' }, { status: 500 })
        )
    );
    fetchWithCsrfMock.mockResolvedValue(
      Response.json({ summary: { mode: 'test', sent: 1 } })
    );
    render(<EmailCampaignsClient />);
    const email = await screen.findByLabelText(/test email for santa launch/i);
    fireEvent.change(email, { target: { value: 'tester@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send Test' }));
    expect(
      await screen.findByText('Sent test email to tester@example.com.')
    ).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /refresh unavailable/i
    );
  });

  it('queues campaign delivery when clicking Send Batch', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ ...initialPayload, sesConfigured: true }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );
    fetchWithCsrfMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          queued: true,
          summary: { mode: 'queued', remainingEligible: 200, sent: 0 },
        }),
        { status: 202 }
      )
    );

    render(<EmailCampaignsClient />);

    const sendBtn = await screen.findByRole('button', { name: 'Send Batch' });
    fireEvent.click(sendBtn);

    expect(
      await screen.findByText(
        /campaign queued for background delivery via aws ses worker/i
      )
    ).toBeInTheDocument();
  });
});
