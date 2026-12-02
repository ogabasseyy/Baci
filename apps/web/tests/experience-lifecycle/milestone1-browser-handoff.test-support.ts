import { NextRequest } from 'next/server';
import { chromium } from 'playwright';
import { expect } from 'vitest';
import {
  OPTIONS as optionsBootstrap,
  POST as postBootstrap,
} from '@/app/api/storefront/cart/bootstrap/route';
import {
  OPTIONS as optionsHandoff,
  POST as postIssueHandoff,
} from '@/app/api/storefront/cart/handoff/route';
import {
  OPTIONS as optionsCart,
  POST as postCreateCart,
} from '@/app/api/storefront/cart/route';
import type { startWorkerPreviewHarness } from '../../tools/experience-runner/worker-preview-harness';

export { verifyNativeHandoffRedeemCheckoutAndShipping } from './milestone1-native-handoff-verify.test-support';

export async function runPlaywrightDesktopMobileAndCartHandoff(params: {
  activeHarness: Awaited<ReturnType<typeof startWorkerPreviewHarness>>;
  previewUrl: string;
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
              headers: cleanHeaders(await r.allHeaders()),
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
          const headers = cleanHeaders(await r.allHeaders());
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

      await page.goto(params.previewUrl, { waitUntil: 'networkidle' });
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

      const pdpNav = await page.goto(
        'https://orbit-gadgets.mybaci.store/products/orbit-pro-x',
        {
          waitUntil: 'networkidle',
        }
      );
      expect(pdpNav?.status()).toBe(200);
      await page
        .getByRole('heading', { name: /Orbit Pro X/i })
        .waitFor({ state: 'visible' });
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
