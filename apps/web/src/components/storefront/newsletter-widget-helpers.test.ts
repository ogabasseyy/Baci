import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isNewsletterSuppressed,
  NEWSLETTER_DISMISSED_KEY,
  NEWSLETTER_SUBSCRIBED_KEY,
  submitNewsletterSubscription,
} from './newsletter-widget-helpers';

describe('newsletter-widget-helpers', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('detects subscribed and recent dismissal states', () => {
    expect(isNewsletterSuppressed()).toBe(false);
    localStorage.setItem(NEWSLETTER_DISMISSED_KEY, new Date().toISOString());
    expect(isNewsletterSuppressed()).toBe(true);
    localStorage.clear();
    localStorage.setItem(NEWSLETTER_SUBSCRIBED_KEY, 'true');
    expect(isNewsletterSuppressed()).toBe(true);
  });

  it('posts subscription payload with optional turnstileToken', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}', { status: 200 }));

    const ok = await submitNewsletterSubscription('a@b.com', 'm-1', 'tok-1');
    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/newsletter/subscribe',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          email: 'a@b.com',
          merchantId: 'm-1',
          source: 'widget',
          turnstileToken: 'tok-1',
        }),
      })
    );
  });
});
