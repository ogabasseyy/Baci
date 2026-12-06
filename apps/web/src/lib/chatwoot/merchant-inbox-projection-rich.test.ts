import { describe, expect, it } from 'vitest';
import { projectMerchantInboxMessage } from './merchant-inbox-projection';

const CREATED = 1_763_186_400;

describe('projectMerchantInboxMessage rich Ekaette attachments', () => {
  it('projects valid comparisonCard, specHighlights, and deliveryQuote for assistant messages', () => {
    const projected = projectMerchantInboxMessage({
      id: 201,
      content: 'Here is a side-by-side comparison.',
      message_type: 1,
      created_at: CREATED,
      sender: { type: 'agent_bot', name: 'Ekaette' },
      content_type: 'text',
      content_attributes: {
        ekaette_comparison_card: {
          title: 'Compare products',
          items: [
            {
              slug: 'iphone-15-pro',
              name: 'iPhone 15 Pro',
              brand: 'Apple',
              priceLabel: '₦1,450,000',
              availability: 'in_stock',
              variantSummary: '256GB · New',
            },
            {
              slug: 'samsung-s24-ultra',
              name: 'Samsung S24 Ultra',
              priceLabel: '₦1,350,000',
              availability: 'check_options',
            },
          ],
        },
        ekaette_spec_highlights: [
          {
            productName: 'iPhone 15 Pro',
            topic: 'MagSafe support',
            summary: 'Supports MagSafe up to 15W.',
            source: 'https://support.apple.com/iphone-15-pro',
          },
        ],
        ekaette_delivery_quote: {
          state: 'Lagos',
          currency: 'NGN',
          timelineNote: 'Same-day or next-day delivery within Lagos.',
          options: [
            {
              displayName: 'GIGL Express',
              price: 4500,
              currency: 'NGN',
              deliveryRange: '1-2 business days',
            },
          ],
        },
      },
    });

    expect(projected).toMatchObject({
      id: 201,
      sender: 'assistant',
      comparisonCard: { title: 'Compare products' },
      specHighlights: [{ productName: 'iPhone 15 Pro' }],
      deliveryQuote: { state: 'Lagos' },
    });
  });

  it('ignores malformed rich attributes and never attaches them to customer messages', () => {
    const malformedAssistant = projectMerchantInboxMessage({
      id: 202,
      content: 'Reply with malformed attributes.',
      message_type: 1,
      created_at: CREATED,
      sender: { type: 'agent_bot' },
      content_attributes: {
        ekaette_comparison_card: { title: 'Bad', items: [] },
        ekaette_spec_highlights: 'not-an-array',
        ekaette_delivery_quote: { state: '', options: [] },
      },
    });
    expect(malformedAssistant).toMatchObject({
      id: 202,
      sender: 'assistant',
      text: 'Reply with malformed attributes.',
    });
    expect(malformedAssistant?.comparisonCard).toBeUndefined();
    expect(malformedAssistant?.specHighlights).toBeUndefined();
    expect(malformedAssistant?.deliveryQuote).toBeUndefined();

    const customerMessage = projectMerchantInboxMessage({
      id: 203,
      content: 'Customer spoofed attributes',
      message_type: 0,
      created_at: CREATED,
      content_attributes: {
        ekaette_delivery_quote: {
          state: 'Abuja',
          currency: 'NGN',
          timelineNote: '2-3 days',
          options: [{ displayName: 'GIGL', price: 5000, currency: 'NGN' }],
        },
      },
    });
    expect(customerMessage).toMatchObject({
      id: 203,
      sender: 'customer',
      text: 'Customer spoofed attributes',
    });
    expect(customerMessage?.deliveryQuote).toBeUndefined();
  });
});
