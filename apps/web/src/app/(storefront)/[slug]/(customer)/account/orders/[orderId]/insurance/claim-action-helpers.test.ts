import { describe, expect, it } from 'vitest';
import {
  resolveClaimUrl,
  resolveInspectionUrl,
  resolveInsuranceCta,
} from './claim-action-helpers';

describe('resolveClaimUrl', () => {
  it('returns the hosted claim link when present', () => {
    expect(
      resolveClaimUrl({ claimLink: 'https://mycover.ai/purchase?q=claim' })
    ).toBe('https://mycover.ai/purchase?q=claim');
  });

  it('trims surrounding whitespace', () => {
    expect(
      resolveClaimUrl({ claimLink: '  https://mycover.ai/purchase?q=c  ' })
    ).toBe('https://mycover.ai/purchase?q=c');
  });

  it('returns null when the link is missing, null, or blank', () => {
    expect(resolveClaimUrl({})).toBeNull();
    expect(resolveClaimUrl({ claimLink: null })).toBeNull();
    expect(resolveClaimUrl({ claimLink: '   ' })).toBeNull();
  });

  it('returns null for unsafe schemes, non-MyCover hosts, or malformed URLs', () => {
    expect(resolveClaimUrl({ claimLink: 'javascript:alert(1)' })).toBeNull();
    expect(
      resolveClaimUrl({ claimLink: 'data:text/html,<script/>' })
    ).toBeNull();
    expect(
      resolveClaimUrl({ claimLink: 'http://mycover.ai/purchase' })
    ).toBeNull();
    expect(
      resolveClaimUrl({ claimLink: 'https://evil.test/purchase' })
    ).toBeNull();
    expect(resolveClaimUrl({ claimLink: 'not-a-url' })).toBeNull();
  });
});

describe('resolveInspectionUrl', () => {
  it('returns the hosted inspection link when present', () => {
    expect(
      resolveInspectionUrl({
        inspectionLink: 'https://mycover.ai/purchase?q=inspect',
      })
    ).toBe('https://mycover.ai/purchase?q=inspect');
  });

  it('returns null when the link is missing or blank', () => {
    expect(resolveInspectionUrl({})).toBeNull();
    expect(resolveInspectionUrl({ inspectionLink: '' })).toBeNull();
  });
});

describe('resolveInsuranceCta', () => {
  it('waits for delivery before offering inspection', () => {
    expect(
      resolveInsuranceCta({
        inspectionLink: 'https://mycover.ai/purchase?q=inspect',
        inspectionStatus: 'pending',
        claimLink: 'https://mycover.ai/purchase?q=claim',
        orderDelivered: false,
      })
    ).toEqual({ kind: 'awaiting_delivery' });
  });

  it('offers inspection once delivered and inspection is pending', () => {
    expect(
      resolveInsuranceCta({
        inspectionLink: 'https://mycover.ai/purchase?q=inspect',
        inspectionStatus: 'pending',
        claimLink: 'https://mycover.ai/purchase?q=claim',
        orderDelivered: true,
      })
    ).toEqual({
      kind: 'inspect',
      url: 'https://mycover.ai/purchase?q=inspect',
    });
  });

  it('does not allow claims while a pending inspection has no hosted links yet', () => {
    expect(
      resolveInsuranceCta({
        inspectionStatus: 'pending',
        orderDelivered: true,
      })
    ).toEqual({ kind: 'activation_pending' });
  });

  it('keeps the inspection gate when the inspection link is rejected by normalization', () => {
    // Raw inspection_link present (e.g. http or not-yet-allowlisted host) so it
    // normalizes to null, but a valid claim link exists — must stay gated
    // (activation_pending), not offer "File a Claim" before the inspection.
    expect(
      resolveInsuranceCta({
        inspectionLink: 'http://mycover.ai/purchase?q=inspect',
        inspectionStatus: 'pending',
        claimLink: 'https://mycover.ai/purchase?q=claim',
        orderDelivered: true,
      })
    ).toEqual({ kind: 'activation_pending' });
  });

  it('does not treat a claim-only pending default as an inspection gate', () => {
    expect(
      resolveInsuranceCta({
        inspectionStatus: 'pending',
        claimLink: 'https://mycover.ai/purchase?q=claim',
        orderDelivered: true,
      })
    ).toEqual({ kind: 'claim', url: 'https://mycover.ai/purchase?q=claim' });
  });

  it('switches to claim once inspection is completed', () => {
    expect(
      resolveInsuranceCta({
        inspectionLink: 'https://mycover.ai/purchase?q=inspect',
        inspectionStatus: 'completed',
        claimLink: 'https://mycover.ai/purchase?q=claim',
        orderDelivered: true,
      })
    ).toEqual({ kind: 'claim', url: 'https://mycover.ai/purchase?q=claim' });
  });

  it('goes straight to claim when there is no inspection link', () => {
    expect(
      resolveInsuranceCta({
        claimLink: 'https://mycover.ai/purchase?q=claim',
      })
    ).toEqual({ kind: 'claim', url: 'https://mycover.ai/purchase?q=claim' });
  });

  it('returns claim with null url (SDK fallback) when no claim link captured', () => {
    expect(resolveInsuranceCta({ inspectionStatus: 'completed' })).toEqual({
      kind: 'claim',
      url: null,
    });
  });

  it('keeps hosted claim actions available once MyCover has an existing claim state', () => {
    expect(
      resolveInsuranceCta({
        claimLink: 'https://mycover.ai/purchase?q=claim',
        claimStage: 'Offer sent',
        claimStatus: 'offer_sent',
        inspectionStatus: 'completed',
      })
    ).toEqual({
      kind: 'claim_existing',
      url: 'https://mycover.ai/purchase?q=claim',
    });

    expect(
      resolveInsuranceCta({
        claimLink: 'https://mycover.ai/purchase?q=claim',
        claimStatus: 'pending',
        inspectionStatus: 'completed',
      })
    ).toEqual({
      kind: 'claim_existing',
      url: 'https://mycover.ai/purchase?q=claim',
    });
  });

  it('suppresses hosted claim actions for terminal claim states', () => {
    expect(
      resolveInsuranceCta({
        claimLink: 'https://mycover.ai/purchase?q=claim',
        claimStatus: 'paid',
        inspectionStatus: 'completed',
      })
    ).toEqual({ kind: 'claim_terminal' });

    expect(
      resolveInsuranceCta({
        claimLink: 'https://mycover.ai/purchase?q=claim',
        claimStatus: 'offer_rejected',
        inspectionStatus: 'completed',
      })
    ).toEqual({ kind: 'claim_terminal' });

    expect(
      resolveInsuranceCta({
        claimLink: 'https://mycover.ai/purchase?q=claim',
        claimStatus: '  PAID  ',
        inspectionStatus: 'completed',
      })
    ).toEqual({ kind: 'claim_terminal' });
  });

  it('keeps existing claim informational when no hosted claim link is stored', () => {
    expect(
      resolveInsuranceCta({
        claimStatus: 'offer_sent',
        inspectionStatus: 'completed',
      })
    ).toEqual({ kind: 'claim_existing', url: null });
  });

  it('blocks claims when pre-loss inspection has failed with or without links', () => {
    expect(
      resolveInsuranceCta({
        inspectionStatus: 'failed',
        inspectionLink: null,
        claimLink: null,
        orderDelivered: true,
      })
    ).toEqual({ kind: 'activation_pending' });

    expect(
      resolveInsuranceCta({
        inspectionStatus: 'failed',
        inspectionLink: null,
        claimLink: 'https://mycover.ai/purchase?q=claim',
        orderDelivered: true,
      })
    ).toEqual({ kind: 'activation_pending' });

    expect(
      resolveInsuranceCta({
        inspectionStatus: 'failed',
        inspectionLink: 'https://mycover.ai/purchase?q=retake',
        claimLink: 'https://mycover.ai/purchase?q=claim',
        orderDelivered: true,
      })
    ).toEqual({
      kind: 'inspect',
      url: 'https://mycover.ai/purchase?q=retake',
    });
  });
});
