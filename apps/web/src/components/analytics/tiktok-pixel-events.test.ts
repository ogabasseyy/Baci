import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { socialPixelContext } from '@/lib/analytics/social-pixel-context';
import { isMarketingAllowed } from '@/lib/marketing-consent';
import { tiktokEvents } from './tiktok-pixel-events';

vi.mock('@/lib/marketing-consent', () => ({
  isMarketingAllowed: vi.fn(),
}));

describe('tiktokEvents', () => {
  const pixelId = 'TTPIXEL123';
  let releasePixel: (() => void) | undefined;
  let trackMock: ReturnType<typeof vi.fn>;
  let identifyMock: ReturnType<typeof vi.fn>;
  let instanceMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    trackMock = vi.fn();
    identifyMock = vi.fn();
    instanceMock = vi.fn(() => ({
      track: trackMock,
      identify: identifyMock,
      page: vi.fn(),
    }));
    window.ttq = {
      track: vi.fn(),
      page: vi.fn(),
      identify: vi.fn(),
      load: vi.fn(),
      instance: instanceMock as NonNullable<Window['ttq']>['instance'],
    };
    vi.mocked(isMarketingAllowed).mockReturnValue(true);
    releasePixel = socialPixelContext.activate('tiktok', pixelId);
    socialPixelContext.markReady('tiktok', pixelId);
  });

  afterEach(() => {
    releasePixel?.();
    delete window.ttq;
  });

  it('tracks viewContent with and without products array', () => {
    tiktokEvents.viewContent('p1', 'Phone', 500, 'NGN', 'evt-1');
    expect(instanceMock).toHaveBeenCalledWith(pixelId);
    expect(trackMock).toHaveBeenCalledWith(
      'ViewContent',
      {
        content_id: 'p1',
        content_ids: ['p1'],
        contents: undefined,
        content_name: 'Phone',
        content_type: 'product',
        price: 500,
        value: 500,
        currency: 'NGN',
      },
      { event_id: 'evt-1' }
    );

    tiktokEvents.viewContent('p1', 'Phone', 500, 'USD', 'evt-2', [
      { id: 'v1', name: 'Phone 128GB', price: 500, quantity: 2 },
    ]);
    expect(trackMock).toHaveBeenLastCalledWith(
      'ViewContent',
      expect.objectContaining({
        content_ids: ['v1'],
        contents: [
          {
            content_id: 'v1',
            content_name: 'Phone 128GB',
            price: 500,
            quantity: 2,
          },
        ],
      }),
      { event_id: 'evt-2' }
    );
  });

  it('tracks addToCart, initiateCheckout, purchase, and search', () => {
    tiktokEvents.addToCart('p1', 'Case', 25, 2, 'USD', 'evt-cart');
    expect(trackMock).toHaveBeenCalledWith(
      'AddToCart',
      {
        content_id: 'p1',
        content_name: 'Case',
        content_type: 'product',
        price: 25,
        quantity: 2,
        value: 50,
        currency: 'USD',
      },
      { event_id: 'evt-cart' }
    );

    tiktokEvents.initiateCheckout(150, 'NGN', ['p1', 'p2'], 'evt-chk');
    expect(trackMock).toHaveBeenCalledWith(
      'InitiateCheckout',
      {
        content_ids: ['p1', 'p2'],
        content_type: 'product',
        value: 150,
        currency: 'NGN',
      },
      { event_id: 'evt-chk' }
    );

    tiktokEvents.purchase('ord-1', 200, 'NGN', [
      { id: 'p1', price: 100, quantity: 2 },
    ]);
    expect(trackMock).toHaveBeenCalledWith('CompletePayment', {
      content_ids: ['p1'],
      content_type: 'product',
      value: 200,
      currency: 'NGN',
      contents: [{ content_id: 'p1', price: 100, quantity: 2 }],
    });

    tiktokEvents.search('laptop');
    expect(trackMock).toHaveBeenCalledWith('Search', { query: 'laptop' });
  });

  it('identifies user only when at least one identifier field is present', () => {
    tiktokEvents.identify();
    expect(identifyMock).not.toHaveBeenCalled();

    tiktokEvents.identify('u@example.com', '+234800', 'ext-1');
    expect(identifyMock).toHaveBeenCalledWith({
      email: 'u@example.com',
      phone_number: '+234800',
      external_id: 'ext-1',
    });
  });

  it('no-ops when marketing consent is denied, pixel is not ready, or ttq.instance is missing', () => {
    vi.mocked(isMarketingAllowed).mockReturnValueOnce(false);
    tiktokEvents.viewContent('p1', 'Phone', 100);
    expect(trackMock).not.toHaveBeenCalled();

    releasePixel?.();
    releasePixel = socialPixelContext.activate('tiktok', pixelId);
    tiktokEvents.addToCart('p1', 'Phone', 100);
    tiktokEvents.initiateCheckout(100);
    tiktokEvents.purchase('ord-1', 100, 'USD', []);
    tiktokEvents.search('tablet');
    tiktokEvents.identify('u@example.com');
    expect(trackMock).not.toHaveBeenCalled();
    expect(identifyMock).not.toHaveBeenCalled();

    socialPixelContext.markReady('tiktok', pixelId);
    window.ttq = {
      track: vi.fn(),
      page: vi.fn(),
      identify: vi.fn(),
      load: vi.fn(),
    };
    tiktokEvents.viewContent('p1', 'Phone', 100);
    expect(trackMock).not.toHaveBeenCalled();
  });
});
