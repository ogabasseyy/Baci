import { describe, expect, it } from 'vitest';
import {
  buildSpecFromMessageParts,
  merchantAgentCatalog,
  SPEC_DATA_PART_TYPE,
} from './index';

describe('merchantAgentCatalog & buildSpecFromMessageParts', () => {
  it('generates an inline system prompt documenting Baci commerce components and safe actions', () => {
    const prompt = merchantAgentCatalog.prompt({ mode: 'inline' });
    expect(prompt).toContain('OrderItemTile');
    expect(prompt).toContain('ProductItemTile');
    expect(prompt).toContain('MetricTile');
    expect(prompt).toContain('ActionButton');
    expect(prompt).toContain('askAssistant');
    expect(prompt).toContain('openScreen');
  });

  it('reconstructs a valid flat Spec from streaming data-spec patches while ignoring non-spec parts', () => {
    const spec = buildSpecFromMessageParts([
      { type: 'text', data: undefined },
      {
        type: SPEC_DATA_PART_TYPE,
        data: {
          type: 'patch',
          patch: { op: 'add', path: '/root', value: 'root-card' },
        },
      },
      {
        type: SPEC_DATA_PART_TYPE,
        data: {
          type: 'patch',
          patch: {
            op: 'add',
            path: '/elements/root-card',
            value: {
              type: 'Card',
              props: { title: 'Recent Orders', badge: 'Store-wide' },
              children: ['order-1'],
            },
          },
        },
      },
      {
        type: SPEC_DATA_PART_TYPE,
        data: {
          type: 'patch',
          patch: {
            op: 'add',
            path: '/elements/order-1',
            value: {
              type: 'OrderItemTile',
              props: {
                orderNumber: '#ORD-101',
                customerName: 'Ada',
                totalLabel: 'NGN 25,000',
                paymentStatus: 'unpaid',
                shippingStatus: 'pending',
              },
              children: [],
            },
          },
        },
      },
    ]);

    expect(spec).not.toBeNull();
    expect(spec?.root).toBe('root-card');
    expect(spec?.elements['root-card']?.type).toBe('Card');
    expect(spec?.elements['order-1']?.type).toBe('OrderItemTile');
  });

  it('returns null when no data-spec parts are present', () => {
    expect(buildSpecFromMessageParts([{ type: 'text' }])).toBeNull();
  });
});
