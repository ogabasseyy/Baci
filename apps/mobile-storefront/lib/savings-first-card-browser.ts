import { openInAppBrowser } from '@/lib/open-in-app-browser';
import { SavingsFirstCardCheckoutSchemas as schemas } from '@/schemas/savings-first-card-checkout';

export async function openSavingsFirstCardBrowser(url: string) {
  const authorizationUrl = schemas.authorizationUrl.parse(url);
  return await openInAppBrowser(authorizationUrl, {
    showInRecents: true,
  });
}
