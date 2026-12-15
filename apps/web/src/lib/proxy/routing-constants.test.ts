import { describe, expect, it } from 'vitest';
import {
  CATEGORY_LISTING_HUB_SEGMENTS,
  INSURANCE_SDK_CLAIM_BRIDGE_PATH,
  MAIN_APP_ROUTES,
  PLATFORM_ROOT_ROUTE_SEGMENTS,
  ROOT_DOMAIN_ONLY_MAIN_APP_ROUTES,
} from './routing-constants';

describe('proxy routing constants', () => {
  it('keeps the remaining proxy-owned route policy constants explicit', () => {
    expect(CATEGORY_LISTING_HUB_SEGMENTS.has('compare')).toBe(true);
    expect(MAIN_APP_ROUTES).toContain('/signup');
    expect(ROOT_DOMAIN_ONLY_MAIN_APP_ROUTES).toEqual(['/checkout']);
    expect(INSURANCE_SDK_CLAIM_BRIDGE_PATH).toBe('/insurance/sdk-claim');
    expect(PLATFORM_ROOT_ROUTE_SEGMENTS.has('insurance')).toBe(true);
  });
});
