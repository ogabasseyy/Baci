export const NEWSLETTER_DISMISSED_KEY = 'baci-newsletter-dismissed';
export const NEWSLETTER_SUBSCRIBED_KEY = 'baci-newsletter-subscribed';

export function isNewsletterSuppressed(): boolean {
  if (localStorage.getItem(NEWSLETTER_SUBSCRIBED_KEY)) {
    return true;
  }

  const dismissed = localStorage.getItem(NEWSLETTER_DISMISSED_KEY);
  if (dismissed) {
    const dismissedDate = new Date(dismissed);
    const daysSinceDismissed =
      (Date.now() - dismissedDate.getTime()) / (1000 * 60 * 60 * 24);
    if (daysSinceDismissed < 7) {
      return true;
    }
  }

  return false;
}

export async function submitNewsletterSubscription(
  email: string,
  merchantId: string | undefined,
  turnstileToken?: string
): Promise<boolean> {
  try {
    const response = await fetch('/api/newsletter/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        merchantId,
        source: 'widget',
        ...(turnstileToken ? { turnstileToken } : {}),
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
