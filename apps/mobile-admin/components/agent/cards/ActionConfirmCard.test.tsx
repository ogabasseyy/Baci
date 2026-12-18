import {
  type ApprovalProposalOutput,
  MERCHANT_AGENT_CONTRACT_VERSION,
} from '@baci/shared/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

const { apiClientMock, invalidateQueriesMock } = vi.hoisted(() => ({
  apiClientMock: vi.fn(),
  invalidateQueriesMock: vi.fn(),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: invalidateQueriesMock }),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

vi.mock('@/lib/api-client', () => {
  class NetworkError extends Error {
    statusCode?: number;
    data?: unknown;
    constructor(
      message: string,
      opts?: { statusCode?: number; data?: unknown }
    ) {
      super(message);
      this.statusCode = opts?.statusCode;
      this.data = opts?.data;
    }
  }
  return {
    apiClient: apiClientMock,
    NetworkError,
  };
});

vi.mock('expo-crypto', () => ({
  randomUUID: () => '44444444-4444-4444-8444-444444444444',
}));

import { ActionConfirmCard } from './ActionConfirmCard';

const PROPOSAL: ApprovalProposalOutput = {
  contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
  approvalId: '22222222-2222-4222-8222-222222222222',
  toolName: 'adjustProductStockOrPrice',
  title: 'Update Count Charger',
  summary: 'Apply price update to Count Charger.',
  severity: 'normal',
  targetLabel: 'Count Charger',
  targetId: 'f1111111-1111-4111-8111-111111111111',
  diff: [{ label: 'Price', before: 'NGN 25,000', after: 'NGN 27,000' }],
  expiresAt: '2026-11-30T08:00:00.000Z',
};

describe('ActionConfirmCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends ONLY idempotencyKey and reuses the same key on retry after a dropped response', async () => {
    apiClientMock
      .mockRejectedValueOnce(new Error('Network dropped'))
      .mockResolvedValueOnce({ outcome: 'replayed', receipt: { ok: true } });

    render(
      <ActionConfirmCard
        merchantId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        onRefreshProposal={vi.fn()}
        proposal={PROPOSAL}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Approve & Apply' }));

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Retry Approve' })
      ).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Retry Approve' }));

    await waitFor(() => {
      expect(screen.getByText('Already applied cleanly.')).toBeTruthy();
    });

    expect(apiClientMock).toHaveBeenCalledTimes(2);
    expect(apiClientMock.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({
        idempotencyKey: PROPOSAL.approvalId,
      })
    );
    expect(apiClientMock.mock.calls[1]?.[1]?.body).toBe(
      apiClientMock.mock.calls[0]?.[1]?.body
    );
    expect(invalidateQueriesMock).toHaveBeenCalledWith({
      queryKey: ['product'],
    });
  });

  it('exposes WhatsApp manual share without Retry when reminder order has no customer email', async () => {
    const { NetworkError } = await import('@/lib/api-client');
    apiClientMock.mockRejectedValueOnce(
      new NetworkError('No customer email on file.', {
        statusCode: 400,
        data: {
          outcome: 'invalid_operation',
          errorCode: 'WHATSAPP_MANUAL_SHARE_ONLY',
          message: 'No customer email on file. Share via WhatsApp instead.',
          whatsappShareUrl: 'https://wa.me/2348011111111?text=Pay',
        },
      })
    );

    render(
      <ActionConfirmCard
        merchantId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        onRefreshProposal={vi.fn()}
        proposal={{
          ...PROPOSAL,
          toolName: 'sendPaymentReminder',
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Approve & Apply' }));

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Share Payment Link on WhatsApp' })
      ).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: 'Retry Approve' })).toBeNull();
  });

  it('surfaces HTTP 410 expired approvals as Refresh & Re-Propose instead of Retry Approve', async () => {
    const { NetworkError } = await import('@/lib/api-client');
    apiClientMock.mockRejectedValueOnce(
      new NetworkError('This approval expired. Ask Baci to propose again.', {
        statusCode: 410,
      })
    );
    const refreshSpy = vi.fn();

    render(
      <ActionConfirmCard
        merchantId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        onRefreshProposal={refreshSpy}
        proposal={PROPOSAL}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Approve & Apply' }));

    const refreshBtn = await screen.findByRole('button', {
      name: 'Refresh & Re-Propose',
    });
    expect(
      screen.getByText('This approval expired. Ask Baci to propose again.')
    ).toBeTruthy();
    fireEvent.click(refreshBtn);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
  });

  it('shows Refresh & Re-Propose on stale approval outcome', async () => {
    apiClientMock.mockResolvedValueOnce({
      outcome: 'stale',
      message: 'Record changed before approval.',
    });
    const refreshSpy = vi.fn();

    render(
      <ActionConfirmCard
        merchantId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        onRefreshProposal={refreshSpy}
        proposal={PROPOSAL}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Approve & Apply' }));

    const refreshBtn = await screen.findByRole('button', {
      name: 'Refresh & Re-Propose',
    });
    fireEvent.click(refreshBtn);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
  });

  it('keeps cancellation recoverable on reject network failure instead of marking rejected', async () => {
    apiClientMock
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ outcome: 'rejected' });

    render(
      <ActionConfirmCard
        merchantId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        onRefreshProposal={vi.fn()}
        proposal={PROPOSAL}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(screen.getByText('Offline')).toBeTruthy();
    });
    const retryCancel = screen.getByRole('button', { name: 'Cancel' });
    fireEvent.click(retryCancel);

    await waitFor(() => {
      expect(
        screen.getByText('Cancelled — no changes were made.')
      ).toBeTruthy();
    });
    expect(apiClientMock).toHaveBeenCalledTimes(2);
  });

  it('keeps Retry Approve instead of Refresh & Re-Propose when HTTP 409 reports in_progress', async () => {
    const { NetworkError } = await import('@/lib/api-client');
    apiClientMock.mockRejectedValueOnce(
      new NetworkError(
        'Reminder is currently being dispatched. Try again shortly.',
        {
          statusCode: 409,
          data: { outcome: 'in_progress' },
        }
      )
    );

    render(
      <ActionConfirmCard
        merchantId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        onRefreshProposal={vi.fn()}
        proposal={PROPOSAL}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Approve & Apply' }));

    expect(
      await screen.findByRole('button', { name: 'Retry Approve' })
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Refresh & Re-Propose' })
    ).toBeNull();
  });
});
