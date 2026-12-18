import { describe, expect, it } from 'vitest';
import { buildJumiaFeedStatusToastMessage } from './jumia-feed-status-toast';

describe('buildJumiaFeedStatusToastMessage', () => {
  it('mentions unavailable feeds without inferring any listing outcome', () => {
    const observations = {
      checked: 3,
      feeds: [
        { status: 'COMPLETED' },
        { status: 'NOT_FOUND' },
        { status: 'ERROR' },
      ],
    };
    expect(buildJumiaFeedStatusToastMessage(observations)).toBe(
      '3 Jumia feeds checked; status unavailable for 2. Listing approval is unverified. Check Vendor Center for listing status.'
    );
  });

  it('reports an empty reconciliation as having no pending feeds', () => {
    expect(buildJumiaFeedStatusToastMessage({})).toBe(
      'No pending Jumia product feeds found'
    );
  });

  it('gives a manual resolution path for an ambiguous submission', () => {
    expect(
      buildJumiaFeedStatusToastMessage({
        manualResolutionRequired: [{ sellerSku: 'SKU-UNKNOWN' }],
      })
    ).toContain(
      'Some submissions have no confirmed receipt. Check Vendor Center and contact support if the listing is absent.'
    );
  });
});
