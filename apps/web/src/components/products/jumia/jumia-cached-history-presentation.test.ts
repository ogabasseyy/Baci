import { describe, expect, it } from 'vitest';
import { presentJumiaCachedHistory } from './jumia-cached-history-presentation';

const checkedAt = '2026-10-25T10:00:00.000Z';

const savedHistory = {
  destinationLabel: 'Nigeria · NG-EXAMPLE',
  connected: false,
  counts: { original: 120, cancelled: 20, submitted: 40, unresolved: 10 },
  preflight: { checked: 119, total: 120 },
  rows: [
    {
      sellerSku: 'sample-submitted',
      submission: { kind: 'recorded', feedId: 'saved-feed-1' },
      feed: { state: 'complete', checkedAt },
      qc: { state: 'approved', checkedAt },
      product: { state: 'found', checkedAt },
      visibility: { state: 'visible', checkedAt },
    },
    {
      sellerSku: 'sample-unknown',
      submission: { kind: 'unknown' },
    },
    {
      sellerSku: 'sample-cancelled',
      submission: { kind: 'cancelled-before-send' },
    },
  ],
} as const;

describe('presentJumiaCachedHistory', () => {
  it('displays missing connection and SKU without turning unknown counts into zero', () => {
    const view = presentJumiaCachedHistory({
      ...savedHistory,
      connected: null,
      counts: { original: 12, cancelled: 0, submitted: null, unresolved: null },
      preflight: null,
      rows: [{ sellerSku: null, submission: { kind: 'unknown' } }],
    });

    expect(view.connectionNotice).toMatch(/connection.*unknown/i);
    expect(view.rows[0]?.sellerSku).toBeNull();
    expect(view.counts).toEqual({
      original: 12,
      cancelled: 0,
      submitted: null,
      unresolved: null,
    });
    expect(view.preflight).toBeNull();
  });

  it('keeps the saved destination and receipt visible when disconnected', () => {
    const view = presentJumiaCachedHistory(savedHistory);

    expect(view.destinationLabel).toBe('Nigeria · NG-EXAMPLE');
    expect(view.connectionNotice).toMatch(/disconnected.*saved history/i);
    expect(view.rows[0]?.submission).toEqual({
      label: 'Feed receipt recorded',
      feedId: 'saved-feed-1',
    });
  });

  it('does not derive totals from the current page of history', () => {
    const view = presentJumiaCachedHistory(savedHistory);

    expect(view.rows).toHaveLength(3);
    expect(view.counts).toEqual({
      original: 120,
      cancelled: 20,
      submitted: 40,
      unresolved: 10,
    });
    expect(view.preflight).toEqual({ checked: 119, total: 120 });
  });

  it('distinguishes an unknown submission from a confirmed unsent cancellation', () => {
    const view = presentJumiaCachedHistory(savedHistory);

    expect(view.rows[1]?.submission).toEqual({ label: 'Submission unknown' });
    expect(view.rows[2]?.submission).toEqual({
      label: 'Cancelled before submission',
    });
  });

  it('keeps every saved marketplace dimension separate and unverified, even when connected', () => {
    const view = presentJumiaCachedHistory({
      ...savedHistory,
      connected: true,
    });

    expect(view.connectionNotice).toBeNull();
    expect(view.rows[0]).toMatchObject({
      feed: {
        label: 'Feed complete',
        evidence: 'Saved, unverified',
        checkedAt,
      },
      qc: { label: 'QC approved', evidence: 'Saved, unverified', checkedAt },
      product: {
        label: 'Product found',
        evidence: 'Saved, unverified',
        checkedAt,
      },
      visibility: {
        label: 'Reported visible',
        evidence: 'Saved, unverified',
        checkedAt,
      },
    });
  });

  it('does not infer a product or visibility outcome from feed completion and QC approval', () => {
    const view = presentJumiaCachedHistory({
      ...savedHistory,
      rows: [
        { ...savedHistory.rows[0], product: undefined, visibility: undefined },
      ],
    });

    expect(view.rows[0]?.product).toEqual({ label: 'Product unknown' });
    expect(view.rows[0]?.visibility).toEqual({ label: 'Visibility unknown' });
  });

  it('does not replace an unresolved submission with positive marketplace observations', () => {
    const view = presentJumiaCachedHistory({
      ...savedHistory,
      rows: [{ ...savedHistory.rows[0], submission: { kind: 'unknown' } }],
    });

    expect(view.rows[0]?.visibility.label).toBe('Reported visible');
    expect(view.rows[0]?.submission).toEqual({ label: 'Submission unknown' });
  });

  it('does not show a preflight-only item as submitted when no feed exists', () => {
    const view = presentJumiaCachedHistory({
      ...savedHistory,
      rows: [
        { sellerSku: 'sample-preflight', submission: { kind: 'not-started' } },
      ],
    });

    expect(view.rows[0]?.submission).toEqual({
      label: 'Submission not started',
    });
    expect(view.rows[0]?.feed).toEqual({ label: 'Feed status unknown' });
  });
});
