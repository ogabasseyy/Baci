import {
  type DailyBriefingOutput,
  MERCHANT_AGENT_CONTRACT_VERSION,
} from '@baci/shared/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

import { BriefingCard } from './BriefingCard';

describe('BriefingCard RBAC & scope badges', () => {
  it('omits unauthorized sections and displays explicit branch vs Store-wide badges', () => {
    const data: DailyBriefingOutput = {
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      currency: 'NGN',
      generatedAt: '2026-11-30T07:00:00Z',
      orders: {
        authorized: true,
        scope: 'branch',
        branchName: 'Ikeja Branch A',
        totalCount: 12,
        unpaidCount: 3,
        pendingCount: 4,
        processingCount: 2,
      },
      failedCheckouts: {
        authorized: false,
        scope: 'branch',
      },
      revenue: {
        authorized: false,
        scope: 'branch',
      },
      lowStock: {
        authorized: true,
        scope: 'merchant_wide',
        count: 5,
        threshold: 5,
        sampleNames: ['Charger'],
      },
    };

    render(<BriefingCard data={data} onQuickPrompt={vi.fn()} />);

    expect(screen.getByText('Ikeja Branch A')).toBeTruthy();
    expect(screen.getByText('Store-wide')).toBeTruthy();
    expect(screen.queryByText('Today Revenue')).toBeNull();
    expect(screen.queryByText('Unpaid / Failed')).toBeNull();
  });

  it('renders Temporarily unavailable instead of zero when an authorized section fails', () => {
    const data: DailyBriefingOutput = {
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      currency: 'NGN',
      generatedAt: '2026-11-30T07:00:00Z',
      orders: { authorized: false, scope: 'merchant_wide' },
      failedCheckouts: { authorized: false, scope: 'merchant_wide' },
      revenue: {
        authorized: true,
        unavailable: true,
        scope: 'merchant_wide',
      },
      lowStock: { authorized: false, scope: 'merchant_wide' },
    };

    render(<BriefingCard data={data} onQuickPrompt={vi.fn()} />);

    expect(screen.getByText('Temporarily unavailable')).toBeTruthy();
    expect(screen.queryByText('NGN 0')).toBeNull();
  });
});
