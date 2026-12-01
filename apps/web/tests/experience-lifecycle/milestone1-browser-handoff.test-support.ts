import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { chromium } from 'playwright';
import { expect } from 'vitest';
import { POST as postShippingQuotes } from '@/app/api/shipping/quotes/route';
import {
  OPTIONS as optionsBootstrap,
  POST as postBootstrap,
} from '@/app/api/storefront/cart/bootstrap/route';
import { POST as postPrepareCheckout } from '@/app/api/storefront/cart/checkout/route';
import { POST as postRedeemHandoff } from '@/app/api/storefront/cart/handoff/redeem/route';
import {
  OPTIONS as optionsHandoff,
  POST as postIssueHandoff,
} from '@/app/api/storefront/cart/handoff/route';
import {
  OPTIONS as optionsCart,
  POST as postCreateCart,
} from '@/app/api/storefront/cart/route';
import type { startWorkerPreviewHarness } from '../../tools/experience-runner/worker-preview-harness';
import { VARIANT_OBSIDIAN_ID } from './milestone1-db-fixture.test-support';

export async function runPlaywrightDesktopMobileAndCartHandoff(params: {
  activeHarness: Awaited<ReturnType<typeof startWorkerPreviewHarness>>;
  previewToken: string;
}): Promise<string> {
  const browser = await chromium.launch({ headless: true });
  let issuedHandoffUrl = '';

  try {
    for (const viewport of [
      { width: 1440, height: 900, triggerCheckout: false },
      { width: 390, height: 844, triggerCheckout: true },
    ]) {
      const ctx = await browser.newContext({ viewport });
      const cleanHeaders = (raw: Record<string, string>) => {
        const h = new Headers();
        for (const [k, v] of Object.entries(raw)) {
          if (!k.startsWith(':') && k.toLowerCase() !== 'content-length') {
            h.set(k, v);
          }
        }
        return h;
      };

      await ctx.route(
        'https://orbit-gadgets.mybaci.store/**',
        async (route) => {
          const r = route.request();
          const res = await params.activeHarness.fetch(
            new Request(r.url(), {
              method: r.method(),
              headers: cleanHeaders(r.headers()),
            })
          );
          await route.fulfill({
            status: res.status,
            headers: Object.fromEntries(res.headers.entries()),
            body: Buffer.from(await res.arrayBuffer()),
          });
        }
      );

      await ctx.route(
        /^https:\/\/api\.usebaci\.com\/api\/storefront\/cart(?:\/|\?|$)/,
        async (route) => {
          const r = route.request();
          const headers = cleanHeaders(r.headers());
          headers.set('host', 'api.usebaci.com');
          headers.set('x-real-ip', '203.0.113.42');
          const nextReq = new NextRequest(r.url(), {
            method: r.method(),
            headers,
            body:
              r.method() === 'GET' ||
              r.method() === 'HEAD' ||
              r.method() === 'OPTIONS'
                ? undefined
                : (r.postData() ?? undefined),
          });
          const pathname = new URL(r.url()).pathname;
          const res =
            r.method() === 'OPTIONS'
              ? pathname.endsWith('/bootstrap')
                ? await optionsBootstrap(nextReq)
                : pathname.endsWith('/handoff')
                  ? await optionsHandoff(nextReq)
                  : await optionsCart(nextReq)
              : pathname.endsWith('/bootstrap')
                ? await postBootstrap(nextReq)
                : pathname.endsWith('/handoff')
                  ? await postIssueHandoff(nextReq)
                  : await postCreateCart(nextReq);
          await route.fulfill({
            status: res.status,
            headers: Object.fromEntries(res.headers.entries()),
            body: Buffer.from(await res.arrayBuffer()),
          });
        }
      );

      const page = await ctx.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(
        `https://orbit-gadgets.mybaci.store/?preview_token=${params.previewToken}`,
        { waitUntil: 'networkidle' }
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        )
      ).toBe(true);

      const toggleBtn = page.getByRole('button', {
        name: 'Toggle Orbit Quick-Compare',
      });
      await toggleBtn.click();
      const statusEl = page.getByRole('status');
      await statusEl.waitFor({ state: 'visible' });
      expect(await toggleBtn.getAttribute('aria-expanded')).toBe('true');
      expect(await statusEl.textContent()).toContain(
        'Orbit Quick-Compare Drawer Active'
      );

      await page.goto(
        `https://orbit-gadgets.mybaci.store/products/orbit-pro-x?preview_token=${params.previewToken}`,
        { waitUntil: 'networkidle' }
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        )
      ).toBe(true);

      if (viewport.triggerCheckout) {
        const obsidianBtn = page.getByRole('button', {
          name: /Obsidian/i,
        });
        await obsidianBtn.click();
        expect(await obsidianBtn.getAttribute('aria-pressed')).toBe('true');
        await page.getByRole('button', { name: 'Increase quantity' }).click();
        expect(
          (await page.getByLabel('Selected quantity').textContent())?.trim()
        ).toBe('2');
        await page.getByRole('button', { name: 'Checkout on Baci' }).click();
        const out = page.getByTestId('handoff-url');
        await out.waitFor({ state: 'visible' });
        issuedHandoffUrl = (await out.textContent()) ?? '';
        expect(issuedHandoffUrl).toContain(
          'https://orbit-gadgets.usebaci.com/cart#handoff=ch1.'
        );
      }

      expect(pageErrors).toEqual([]);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  return issuedHandoffUrl;
}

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
