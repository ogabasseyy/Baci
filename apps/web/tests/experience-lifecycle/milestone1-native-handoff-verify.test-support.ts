import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { expect } from 'vitest';
import { POST as postShippingQuotes } from '@/app/api/shipping/quotes/route';
import { POST as postBootstrap } from '@/app/api/storefront/cart/bootstrap/route';
import { POST as postPrepareCheckout } from '@/app/api/storefront/cart/checkout/route';
import { POST as postRedeemHandoff } from '@/app/api/storefront/cart/handoff/redeem/route';
import { VARIANT_OBSIDIAN_ID } from './milestone1-db-schema.test-support';

export async function verifyNativeHandoffRedeemCheckoutAndShipping(params: {
  issuedHandoffUrl: string;
  merchantId: string;
  productId: string;
}) {
  const parsedHandoff = new URL(params.issuedHandoffUrl);
  expect(parsedHandoff.origin).toBe('https://orbit-gadgets.usebaci.com');
  expect(parsedHandoff.hostname).not.toBe('shop.orbitgadgets.example');
  const frag = new URLSearchParams(parsedHandoff.hash.slice(1));
  const handoffToken = frag.get('handoff') ?? '';
  const handoffId = frag.get('hid') ?? '';

  const csrf = 'csrf_milestone1_token_1234567890';
  const extractSessionCookie = (res: Response) =>
    (res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') ?? ''])
      .map((raw) => raw.split(';')[0])
      .filter(Boolean)
      .join('; ');

  const baseHeaders = {
    host: 'orbit-gadgets.usebaci.com',
    origin: 'https://orbit-gadgets.usebaci.com',
    'x-merchant-slug': 'orbit-gadgets',
    'x-real-ip': '203.0.113.43',
    'content-type': 'application/json',
    'x-csrf-token': csrf,
  };

  const destBoot = await postBootstrap(
    new NextRequest(
      'https://orbit-gadgets.usebaci.com/api/storefront/cart/bootstrap',
      {
        method: 'POST',
        headers: {
          ...baseHeaders,
          cookie: `__Host-csrf-token=${csrf}; csrf-token=${csrf}`,
        },
        body: JSON.stringify({}),
      }
    )
  );
  expect(destBoot.status).toBe(201);
  const bootCookie = extractSessionCookie(destBoot);

  const redeemed = await postRedeemHandoff(
    new NextRequest(
      'https://orbit-gadgets.usebaci.com/api/storefront/cart/handoff/redeem',
      {
        method: 'POST',
        headers: {
          ...baseHeaders,
          cookie: `${bootCookie}; __Host-csrf-token=${csrf}; csrf-token=${csrf}`,
        },
        body: JSON.stringify({
          attemptId: randomUUID(),
          choice: 'connect',
          expectedIncomingVersion: 1,
          handoffId,
          token: handoffToken,
        }),
      }
    )
  );
  const redeemedJson = await redeemed.json();
  expect(redeemed.status, JSON.stringify(redeemedJson)).toBe(200);
  const sessionCookie = extractSessionCookie(redeemed);

  const prepared = await postPrepareCheckout(
    new NextRequest(
      'https://orbit-gadgets.usebaci.com/api/storefront/cart/checkout',
      {
        method: 'POST',
        headers: {
          ...baseHeaders,
          cookie: `${sessionCookie}; __Host-csrf-token=${csrf}; csrf-token=${csrf}`,
        },
        body: JSON.stringify({
          cartId: redeemedJson.cart.cartId,
          expectedVersion: redeemedJson.cart.version,
          operationId: randomUUID(),
        }),
      }
    )
  );
  expect(prepared.status).toBe(200);
  const checkoutBody = await prepared.json();
  expect(checkoutBody.snapshot.lines).toEqual([
    expect.objectContaining({
      productId: params.productId,
      variantId: VARIANT_OBSIDIAN_ID,
      quantity: 2,
      effectiveUnitPriceMinor: 92000000,
      available: true,
    }),
  ]);

  const shippingRes = await postShippingQuotes(
    new NextRequest('http://orbit-gadgets.localhost/api/shipping/quotes', {
      method: 'POST',
      headers: {
        host: 'orbit-gadgets.localhost',
        'x-merchant-slug': 'orbit-gadgets',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        merchantId: params.merchantId,
        sessionId: randomUUID(),
        shipmentType: 'domestic',
        supports_merchant_rates: true,
        receiver: {
          name: 'Orbit Shopper',
          address: '12 Admiralty Way, Lekki, Lagos',
          city: 'Lekki',
          state: 'Lagos',
          country: 'Nigeria',
          countryCode: 'NG',
        },
        items: [
          {
            name: 'Orbit Pro X (256GB Obsidian)',
            weight: 0.4,
            quantity: 2,
            value: 1840000,
          },
        ],
      }),
    })
  );
  expect(shippingRes.status).toBe(200);
  const shippingJson = await shippingRes.json();
  expect(shippingJson.quotes.all).toEqual(
    expect.arrayContaining([expect.objectContaining({ price: 1500 })])
  );
}
