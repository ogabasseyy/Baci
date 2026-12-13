import { describe, expect, it } from 'vitest';
import {
  renderEyebrowPillHtml,
  renderStampTicketHtml,
  renderStickerGridHtml,
  renderTactileCtaHtml,
} from './santa-2026-v2-blocks';

describe('santa-2026-v2-blocks', () => {
  it('renders eyebrow pills, tickets, sticker grids, and tactile CTAs with escaping', () => {
    const pill = renderEyebrowPillHtml({ eyebrow: 'NEW <2026>', tone: 'gold' });
    const ticket = renderStampTicketHtml({
      ticket: {
        badgeLabel: 'TICKET',
        showApprovedSeal: true,
        rows: [{ label: 'Item', value: 'iPhone 16', valueColor: '#045736' }],
      },
    });
    const grid = renderStickerGridHtml({
      title: 'STAMPS',
      cards: [
        {
          stampCode: 'STAMP 01',
          title: '30% Plan',
          description: 'Split monthly',
          icon: 'bnpl',
          bgColor: '#E0F2FE',
          codeColor: '#0369A1',
        },
      ],
    });
    const cta = renderTactileCtaHtml({
      ctaLabel: 'Join Challenge',
      ctaUrl: 'https://ogabassey.com/santa-savings',
      primaryColor: '#D62027',
    });

    expect(pill).toContain('NEW &lt;2026&gt;');
    expect(ticket).toContain('SANTA APPROVED');
    expect(grid).toContain('dm-glyph-bnpl');
    expect(cta).toContain('https://ogabassey.com/santa-savings');
  });
});
