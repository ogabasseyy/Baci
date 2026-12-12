import { NextRequest, NextResponse } from 'next/server';
import { expect, it, vi } from 'vitest';
import {
  resolveStorefrontPdpCanonicalRedirect,
  resolveStorefrontPdpHardNotFound,
} from './pdp-preflight';
import { resolveProductPreflight } from './resolve-product-preflight';

vi.mock('./pdp-preflight', () => ({
  resolveStorefrontPdpCanonicalRedirect: vi.fn(),
  resolveStorefrontPdpHardNotFound: vi.fn(),
}));
it('uses an early canonical redirect without another lookup or membership check', async () => {
  const response = NextResponse.redirect('https://shop.example/audio/new', 308);
  const result = await resolveProductPreflight({
    request: new NextRequest('https://shop.example/audio/old'),
    pathname: '/audio/old',
    hostname: 'shop.example',
    merchantIdentifier: 'shop',
    userAgent: 'Chrome',
    pendingCanonical: Promise.resolve({ response, skipHardNotFound: false }),
  });
  expect(result).toBe(response);
  expect(resolveStorefrontPdpCanonicalRedirect).not.toHaveBeenCalled();
  expect(resolveStorefrontPdpHardNotFound).not.toHaveBeenCalled();
});
