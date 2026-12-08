import { describe, expect, it } from 'vitest';
import {
  createUnsubscribeToken,
  verifyUnsubscribeToken,
} from './unsubscribe-token';

const SECRET = 'test-unsubscribe-secret-32-chars-minimum';

describe('unsubscribe-token', () => {
  it('creates and verifies a signed unsubscribe token', () => {
    const token = createUnsubscribeToken(
      {
        email: '  Customer@Example.com ',
        merchantId: 'merchant-1',
        campaignId: 'camp-1',
      },
      SECRET
    );

    const verified = verifyUnsubscribeToken(token, SECRET);
    expect(verified).toMatchObject({
      email: 'customer@example.com',
      merchantId: 'merchant-1',
      campaignId: 'camp-1',
    });
  });

  it('rejects tampered or wrong-secret tokens', () => {
    const token = createUnsubscribeToken(
      { email: 'customer@example.com', merchantId: 'merchant-1' },
      SECRET
    );

    expect(verifyUnsubscribeToken(`${token}x`, SECRET)).toBeNull();
    expect(verifyUnsubscribeToken(token, 'wrong-secret')).toBeNull();
  });

  it('rejects expired tokens', () => {
    const expiredToken = createUnsubscribeToken(
      {
        email: 'customer@example.com',
        merchantId: 'merchant-1',
        expiresInSeconds: -60,
      },
      SECRET
    );

    expect(verifyUnsubscribeToken(expiredToken, SECRET)).toBeNull();
  });
});
