import { OGABASSEY_DOMAIN } from '@/config/ogabassey';

const OGABASSEY_AD_TENANTS = new Set(['ogabassey', OGABASSEY_DOMAIN]);

export function isOgabasseyAdTenant(merchantSlug?: string | null): boolean {
  if (!merchantSlug) {
    return false;
  }

  return OGABASSEY_AD_TENANTS.has(merchantSlug.trim().toLowerCase());
}
