import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWithCsrf } from '@/lib/api-client';
import { AssuranceSyncCard } from './assurance-sync-card';

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: vi.fn(),
}));

const mockFetchWithCsrf = vi.mocked(fetchWithCsrf);

describe('AssuranceSyncCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders mode badges and expiring count when > 0', () => {
    render(<AssuranceSyncCard isTestMode={true} expiringSoonCount={4} />);

    expect(screen.getByText('Test Mode')).toBeInTheDocument();
    expect(screen.getByText('4 Expiring Soon')).toBeInTheDocument();
  });

  it('syncs legacy policies and displays summary including truncation notice', async () => {
    mockFetchWithCsrf.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        summary: {
          fetched: 20,
          imported: 5,
          updated: 15,
          matchedCustomers: 4,
          unmatched: 1,
          totalAvailable: 45,
          truncated: true,
        },
      }),
    } as Response);

    render(<AssuranceSyncCard isTestMode={false} />);

    fireEvent.click(
      screen.getByRole('button', { name: /sync active mycover policies/i })
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Synced 20 active policy\(s\): 5 imported/i)
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText(/more policies remain on MyCover/i)
    ).toBeInTheDocument();
  });

  it('notifies legacy policyholders and surfaces API errors on expiry reminder failure', async () => {
    mockFetchWithCsrf
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          summary: {
            candidates: 3,
            emailed: 3,
            pushed: 2,
            failed: 0,
          },
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: 'Cron quota exceeded' }),
      } as Response);

    render(<AssuranceSyncCard isTestMode={false} />);

    fireEvent.click(
      screen.getByRole('button', { name: /notify matched policyholders/i })
    );
    await waitFor(() => {
      expect(
        screen.getByText(
          /Processed 3 policyholder\(s\): 3 emailed, 2 app push/i
        )
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', { name: /send expiry reminders/i })
    );
    await waitFor(() => {
      expect(screen.getByText('Cron quota exceeded')).toBeInTheDocument();
    });
  });
});
