import { describe, expect, it } from 'vitest';
import { santaTeamRequestPushBody } from './santa-team-request-note';

describe('santaTeamRequestPushBody', () => {
  it('fits a long product name into a short push', () => {
    const body = santaTeamRequestPushBody({
      productName: 'X'.repeat(200),
      offeredPrice: 70000,
      catalogPrice: 100000,
      currency: 'NGN',
    });
    expect(body.length).toBeLessThanOrEqual(178);
    expect(body).toContain('₦70,000');
    expect(body).toMatch(/answer the customer\.$/);
  });
});
