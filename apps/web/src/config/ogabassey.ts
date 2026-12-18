import { DEFAULT_MEDIA_CDN_ORIGIN } from '@/config/cdn';

export const OGABASSEY_SLUG = 'ogabassey';
export const OGABASSEY_BRAND_NAME = 'Ogabassey';
export const OGABASSEY_DOMAIN = 'ogabassey.com';
export const OGABASSEY_URL = `https://${OGABASSEY_DOMAIN}`;
export const OGABASSEY_HOME_URL = `${OGABASSEY_URL}/`;
export const OGABASSEY_SUPPORT_EMAIL = 'support@ogabassey.com';
export const OGABASSEY_TITLE =
  'Ogabassey — Phones, Laptops, Swaps & Pay Small Small';
export const OGABASSEY_DESCRIPTION =
  'Shop new, open-box & tested UK-used iPhones, Samsung, laptops & gaming in Nigeria. Swap devices, book repairs, or Pay Small Small with GIGL delivery.';
/** First-viewport home extract. Keep this shorter than the H1 box. */
export const OGABASSEY_HOME_LCP_SUPPORT =
  'Shop phones, laptops, consoles and gadgets in Nigeria.';
export const OGABASSEY_SOCIAL_IMAGE_URL = `${OGABASSEY_URL}/social/ogabassey-home-v1.jpg`;
export const OGABASSEY_SANTA_SOCIAL_IMAGE_URL = `${OGABASSEY_URL}/social/santa-savings-2026-v1.jpg`;
export const OGABASSEY_SOCIAL_IMAGE_FORMAT = {
  width: 1200,
  height: 630,
  type: 'image/jpeg',
} as const;
/**
 * Committed slide-0 hero image (raw CDN URL, before transform params) for the
 * earliest preload slot. Source: the launch-products feed behind
 * `resolveOgabasseyHomeHeroShell` — refresh this when hero merchandising
 * rotates slide-0. Safety, in order: the projection builder allowlists the
 * CDN origin (a bad value renders nothing); this URL NEVER renders UI (the
 * publication guard owns all visible output); worst case of staleness is an
 * unused preload fetch, deduped away when it still matches.
 */
export const OGABASSEY_HOME_COMMITTED_HERO_IMAGE_URL =
  'https://cdn.ogabassey.com/core-assets/products/iphone-duo-night-sky-20261026.avif';
export const OGABASSEY_TWITTER_HANDLE = '@ogabasseyy';

export const OGABASSEY_MERCHANT_ID = '6b5cb8a4-5575-456c-b936-8cdfae30db74';
/** Ogabassey's PiggyVest Expense Profile (Main) wallet that holds invoice one-time accounts. Not a secret. */
export const OGABASSEY_PIGGYVEST_INVOICE_WALLET_ID =
  '01KANDA7A3TBX63MW1HXH7CPRF';
const OGABASSEY_FAVICON_BASE_PATH = `merchants/${OGABASSEY_MERCHANT_ID}/favicon`;

export const OGABASSEY_FAVICON_URL = `${DEFAULT_MEDIA_CDN_ORIGIN}/media/${OGABASSEY_FAVICON_BASE_PATH}/favicon-32.png`;
export const OGABASSEY_APPLE_TOUCH_ICON_URL = `${DEFAULT_MEDIA_CDN_ORIGIN}/media/${OGABASSEY_FAVICON_BASE_PATH}/apple-touch-icon.png`;
