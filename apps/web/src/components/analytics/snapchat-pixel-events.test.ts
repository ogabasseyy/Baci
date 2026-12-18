import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { socialPixelContext } from '@/lib/analytics/social-pixel-context';
import { isMarketingAllowed } from '@/lib/marketing-consent';
import { snapchatEvents } from './snapchat-pixel-events';

vi.mock('@/lib/marketing-consent', () => ({
  isMarketingAllowed: vi.fn(),
}));

describe('snapchatEvents', () => {
  const pixelId = '11111111-2222-3333-4444-555555555555';
  let releasePixel: (() => void) | undefined;
  let snaptrMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    snaptrMock = vi.fn();
    window.snaptr = snaptrMock as unknown as Window['snaptr'];
    vi.mocked(isMarketingAllowed).mockReturnValue(true);
    releasePixel = socialPixelContext.activate('snapchat', pixelId);
    socialPixelContext.markReady('snapchat', pixelId);
  });

  afterEach(() => {
    releasePixel?.();
    delete window.snaptr;
  });

  it('tracks viewContent, addToCart, startCheckout, purchase, search, and signUp when allowed and ready', () => {
    snapchatEvents.viewContent('p1', 120, 'NGN', 'evt-1', ['p1', 'p2']);
    expect(snaptrMock).toHaveBeenCalledWith('track', pixelId, 'VIEW_CONTENT', {
      item_ids: ['p1', 'p2'],
      price: 120,
      currency: 'NGN',
      client_dedup_id: 'evt-1',
    });

    snapchatEvents.addToCart('p1', 50, 'USD', 'evt-2', 3);
    expect(snaptrMock).toHaveBeenCalledWith('track', pixelId, 'ADD_CART', {
      item_ids: ['p1'],
      price: 150,
      number_items: 3,
      currency: 'USD',
      client_dedup_id: 'evt-2',
    });

    snapchatEvents.startCheckout(300, 'USD', ['p1'], 'evt-3');
    expect(snaptrMock).toHaveBeenCalledWith(
      'track',
      pixelId,
      'START_CHECKOUT',
      {
        item_ids: ['p1'],
        price: 300,
        currency: 'USD',
        client_dedup_id: 'evt-3',
      }
    );

    snapchatEvents.purchase('ord-1', 450, 'NGN', ['p1', 'p2']);
    expect(snaptrMock).toHaveBeenCalledWith('track', pixelId, 'PURCHASE', {
      item_ids: ['p1', 'p2'],
      price: 450,
      currency: 'NGN',
      transaction_id: 'ord-1',
    });

    snapchatEvents.search('iphone');
    expect(snaptrMock).toHaveBeenCalledWith('track', pixelId, 'SEARCH', {
      search_string: 'iphone',
    });

    snapchatEvents.signUp();
    expect(snaptrMock).toHaveBeenCalledWith('track', pixelId, 'SIGN_UP');
  });

  it('initializes user data only when email or phone is provided', () => {
    snapchatEvents.setUserData(pixelId);
    expect(snaptrMock).not.toHaveBeenCalled();

    snapchatEvents.setUserData(pixelId, 'a@b.com', '+2348000000');
    expect(snaptrMock).toHaveBeenCalledWith('init', pixelId, {
      user_email: 'a@b.com',
      user_phone_number: '+2348000000',
    });
  });

  it('no-ops when marketing consent is denied, pixel is not ready, or snaptr is unavailable', () => {
    vi.mocked(isMarketingAllowed).mockReturnValueOnce(false);
    snapchatEvents.viewContent('p1', 100);
    expect(snaptrMock).not.toHaveBeenCalled();

    releasePixel?.();
    releasePixel = socialPixelContext.activate('snapchat', pixelId);
    snapchatEvents.addToCart('p1', 100);
    snapchatEvents.startCheckout(100);
    snapchatEvents.purchase('ord-1', 100);
    snapchatEvents.search('macbook');
    snapchatEvents.signUp();
    snapchatEvents.setUserData(pixelId, 'a@b.com');
    expect(snaptrMock).not.toHaveBeenCalled();

    socialPixelContext.markReady('snapchat', pixelId);
    delete window.snaptr;
    snapchatEvents.viewContent('p1', 100);
    expect(snaptrMock).not.toHaveBeenCalled();
  });
});
