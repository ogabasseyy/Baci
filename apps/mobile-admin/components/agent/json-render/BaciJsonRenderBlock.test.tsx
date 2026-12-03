import '@testing-library/jest-dom/vitest';
import type { Spec } from '@json-render/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

const { mockRouterPush } = vi.hoisted(() => ({
  mockRouterPush: vi.fn(),
}));

vi.mock('expo-router', () => ({
  router: { push: mockRouterPush },
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: LIGHT_COLORS,
    isDark: false,
  }),
}));

import { BaciJsonRenderBlock } from './BaciJsonRenderBlock';

describe('BaciJsonRenderBlock (@json-render/react-native)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders native Baci components from a json-render spec and wires askAssistant + openScreen actions', () => {
    const onQuickPrompt = vi.fn();
    const onDismissSheet = vi.fn();
    const orderId = '11111111-1111-4111-8111-111111111111';

    const spec: Spec = {
      root: 'summary-card',
      elements: {
        'summary-card': {
          type: 'Card',
          props: {
            title: 'Unpaid Orders',
            subtitle: 'Store-wide',
            badge: '1 pending',
            badgeTone: 'warning',
          },
          children: ['order-row'],
        },
        'order-row': {
          type: 'OrderItemTile',
          props: {
            orderNumber: '#ORD-204',
            customerName: 'Wonder Umar',
            totalLabel: 'NGN 277,219',
            paymentStatus: 'unpaid',
            shippingStatus: 'pending',
          },
          children: ['actions-row'],
        },
        'actions-row': {
          type: 'Row',
          props: { gap: 8 },
          children: ['remind-btn', 'open-btn'],
        },
        'remind-btn': {
          type: 'ActionButton',
          props: { label: 'Send Reminder', variant: 'warning' },
          on: {
            press: {
              action: 'askAssistant',
              params: {
                prompt: `Propose sending a payment reminder for order ${orderId}`,
              },
            },
          },
          children: [],
        },
        'open-btn': {
          type: 'ActionButton',
          props: { label: 'Open Order', variant: 'outline' },
          on: {
            press: {
              action: 'openScreen',
              params: {
                route: '/(admin)/order/[id]',
                entityId: orderId,
              },
            },
          },
          children: [],
        },
      },
    };

    render(
      <BaciJsonRenderBlock
        onDismissSheet={onDismissSheet}
        onQuickPrompt={onQuickPrompt}
        spec={spec}
      />
    );

    expect(screen.getByText('Unpaid Orders')).toBeInTheDocument();
    expect(screen.getByText('#ORD-204')).toBeInTheDocument();
    expect(screen.getByText('Wonder Umar')).toBeInTheDocument();
    expect(screen.getByText('NGN 277,219')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send Reminder' }));
    expect(onQuickPrompt).toHaveBeenCalledWith(
      `Propose sending a payment reminder for order ${orderId}`
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Order' }));
    expect(onDismissSheet).toHaveBeenCalledTimes(1);
    expect(mockRouterPush).toHaveBeenCalledWith(`/(admin)/order/${orderId}`);
    expect(screen.getByTestId('baci-json-render-provenance')).toBeTruthy();
  });

  it('ignores openScreen when a parameterized route has a missing or non-UUID entityId', () => {
    const onDismissSheet = vi.fn();
    const spec: Spec = {
      root: 'bad-nav',
      elements: {
        'bad-nav': {
          type: 'ActionButton',
          props: { label: 'Bad Link', variant: 'outline' },
          on: {
            press: {
              action: 'openScreen',
              params: {
                route: '/(admin)/order/[id]',
                entityId: '../../settings',
              },
            },
          },
          children: [],
        },
      },
    };

    render(
      <BaciJsonRenderBlock
        onDismissSheet={onDismissSheet}
        onQuickPrompt={vi.fn()}
        spec={spec}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Bad Link' }));
    expect(onDismissSheet).not.toHaveBeenCalled();
    expect(mockRouterPush).not.toHaveBeenCalled();
  });
});
