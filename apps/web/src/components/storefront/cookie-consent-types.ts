export const COOKIE_CONSENT_KEY = 'baci-cookie-consent';

export const POST_LCP_CONSENT_DELAY_MS = 6000;
export const CONSENT_CLOSE_ANIMATION_MS = 200;

export interface CookiePreferences {
  necessary: boolean; // Always true, required for site functionality
  analytics: boolean; // Google Analytics, etc.
  marketing: boolean; // Ad tracking, retargeting
  functional: boolean; // Preferences, language settings
}
