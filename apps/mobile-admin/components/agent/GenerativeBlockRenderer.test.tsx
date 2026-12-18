import {
  type ManualOrderDraft,
  MERCHANT_AGENT_CONTRACT_VERSION,
} from '@baci/shared/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

const { orderCardPropsSpy } = vi.hoisted(() => ({
  orderCardPropsSpy: vi.fn(),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

vi.mock('expo-router', () => ({
  router: { push: vi.fn() },
}));

vi.mock('./cards/ActionConfirmCard', () => ({
  ActionConfirmCard: () => <div>MockActionConfirm</div>,
}));

vi.mock('./cards/EditableDraftProductCard', () => ({
  EditableDraftProductCard: () => <div>MockProductDraft</div>,
}));

vi.mock('./cards/EditableDraftOrderCard', () => ({
  EditableDraftOrderCard: (props: Record<string, unknown>) => {
    orderCardPropsSpy(props);
    return <div>OrderDraft:{String(props.draftKey)}</div>;
  },
}));

import { GenerativeBlockRenderer } from './GenerativeBlockRenderer';

const SAMPLE_DRAFT: ManualOrderDraft = {
  contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
  customerName: 'Ada Obi',
  currency: 'NGN',
  paymentStatus: 'unpaid',
  discountAmount: 0,
  shippingFee: 0,
  taxAmount: 0,
  items: [{ name: 'Charger', quantity: 1, price: 15000 }],
};

describe('GenerativeBlockRenderer', () => {
  it('passes distinct toolCallId draftKeys for identical order drafts and renders error states', () => {
    orderCardPropsSpy.mockClear();
    render(
      <div>
        <GenerativeBlockRenderer
          attachedPhoto={null}
          merchantId="m-1"
          onDismissSheet={vi.fn()}
          onQuickPrompt={vi.fn()}
          part={{
            type: 'tool-prepareManualOrderDraft',
            toolCallId: 'call-A',
            state: 'output-available',
            output: SAMPLE_DRAFT,
          }}
        />
        <GenerativeBlockRenderer
          attachedPhoto={null}
          merchantId="m-1"
          onDismissSheet={vi.fn()}
          onQuickPrompt={vi.fn()}
          part={{
            type: 'tool-prepareManualOrderDraft',
            toolCallId: 'call-B',
            state: 'output-available',
            output: SAMPLE_DRAFT,
          }}
        />
        <GenerativeBlockRenderer
          attachedPhoto={null}
          merchantId="m-1"
          onDismissSheet={vi.fn()}
          onQuickPrompt={vi.fn()}
          part={{
            type: 'tool-listOrders',
            toolCallId: 'call-err',
            state: 'output-error',
            errorText: 'Query failed',
          }}
        />
      </div>
    );

    expect(screen.getByText('OrderDraft:call-A')).toBeTruthy();
    expect(screen.getByText('OrderDraft:call-B')).toBeTruthy();
    expect(screen.getByText('Query failed')).toBeTruthy();
  });
});
