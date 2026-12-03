import { createRequire } from 'node:module';
import type { StorageLike } from '@baci/experience-sdk';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MERCHANT_A_ID,
  PRODUCT_ORBIT_ID,
  SECRET_COST_PRICE,
  VARIANT_OBSIDIAN_ID,
  VARIANT_SILVER_ID,
} from './milestone1-mcp-state.test-support';

export function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

export function createPortableOrbitAnonClient(): SupabaseClient {
  const variant = (id: string, label: string, price: number) => ({
    id,
    label,
    price,
    priceNgn: price,
    inStock: true,
    available: true,
  });
  const privateProductRecord = {
    id: PRODUCT_ORBIT_ID,
    slug: 'orbit-pro-x',
    name: 'Orbit Pro X',
    price: 850000,
    priceNgn: 850000,
    cost_price: SECRET_COST_PRICE,
    currency: 'NGN',
    inStock: true,
    available: true,
    variants: [
      variant(VARIANT_SILVER_ID, '128GB Silver', 850000),
      variant(VARIANT_OBSIDIAN_ID, '256GB Obsidian', 920000),
    ],
  };
  const { cost_price: _omittedCost, ...anonCatalogProduct } =
    privateProductRecord;

  return {
    rpc: (fn: string, args: Record<string, unknown>) => {
      if (fn === 'search_edge_storefront_catalog') {
        return Promise.resolve({
          data: {
            merchantId: MERCHANT_A_ID,
            generation: 1,
            availabilityGeneration: 1,
            title: 'Orbit Catalog',
            categoryExists: true,
            products: [anonCatalogProduct],
            facets: { brands: [], conditions: [], totalMatches: 1 },
          },
          error: null,
        });
      }
      const match =
        fn === 'get_edge_storefront_product' &&
        args.p_product_slug === 'orbit-pro-x';
      return Promise.resolve({
        data: {
          merchantId: MERCHANT_A_ID,
          generation: 1,
          availabilityGeneration: 1,
          product: match ? anonCatalogProduct : null,
        },
        error: null,
      });
    },
  } as unknown as SupabaseClient;
}

export function createPortableCartFetch(
  cartLines: Array<{ productId: string; variantId?: string; quantity: number }>
): typeof fetch {
  const issuedSessionProofs = new Set<string>();
  const readAuthBearer = (headers: HeadersInit | undefined): string => {
    if (!headers) return '';
    const h = new Headers(headers);
    return (h.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  };
  return (input, init) => {
    const u = new URL(String(input));
    if (u.pathname === '/api/storefront/cart/bootstrap') {
      return Promise.resolve(
        Response.json(
          { proof: 'cp1.Ym9vdHN0cmFw.c2lnbmF0dXJl', scope: 'bootstrap' },
          { status: 201 }
        )
      );
    }
    if (u.pathname === '/api/storefront/cart' && init?.method === 'POST') {
      if (readAuthBearer(init.headers) !== 'cp1.Ym9vdHN0cmFw.c2lnbmF0dXJl') {
        return Promise.resolve(
          Response.json({ error: 'Bootstrap proof required' }, { status: 401 })
        );
      }
      const body = JSON.parse(String(init.body)) as {
        lines: Array<{
          item: { productId: string; variantId?: string };
          quantity: number;
        }>;
      };
      for (const line of body.lines) {
        cartLines.push({
          productId: line.item.productId,
          variantId: line.item.variantId,
          quantity: line.quantity,
        });
      }
      const sessionProof = 'cp1.c2Vzc2lvbg.c2lnbmF0dXJl';
      issuedSessionProofs.add(sessionProof);
      return Promise.resolve(
        Response.json(
          {
            proof: sessionProof,
            scope: 'session',
            cart: {
              cartId: 'cart-orbit-1',
              currency: 'NGN',
              version: 1,
              lines: cartLines.map((l, idx) => ({
                id: `line-${idx + 1}`,
                item: {
                  productId: l.productId,
                  ...(l.variantId ? { variantId: l.variantId } : {}),
                },
                quantity: l.quantity,
                unitPriceMinor: 92000000,
              })),
              totalMinor: 184000000,
            },
          },
          { status: 201 }
        )
      );
    }
    if (u.pathname === '/api/storefront/cart/handoff') {
      if (
        init?.method !== 'POST' ||
        cartLines.length === 0 ||
        !issuedSessionProofs.has(readAuthBearer(init.headers))
      ) {
        return Promise.resolve(
          Response.json(
            { error: 'Active cart session proof required' },
            { status: 401 }
          )
        );
      }
      const hid = '77777777-7777-4777-8777-777777777777';
      return Promise.resolve(
        Response.json(
          {
            handoffId: hid,
            continueUrl: `https://orbit-gadgets.usebaci.com/cart#handoff=ch1.orbit_valid_secret_123456&hid=${hid}`,
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
          },
          { status: 201 }
        )
      );
    }
    return Promise.resolve(
      Response.json({ error: 'Unexpected path' }, { status: 404 })
    );
  };
}

interface JsdomInstance {
  window: Window &
    typeof globalThis & { eval: (code: string) => unknown; close: () => void };
}
const requireModule = createRequire(import.meta.url);
const { JSDOM } = requireModule('jsdom') as {
  JSDOM: new (
    html: string,
    options: { url: string; runScripts: 'outside-only' }
  ) => JsdomInstance;
};

export async function hydrateAndDriveOrbitPdpCheckout(params: {
  pdpHtml: string;
  clientCode: string;
  portableFetch: typeof fetch;
}): Promise<string> {
  const dom = new JSDOM(params.pdpHtml, {
    url: 'https://orbit-gadgets.mybaci.store/products/orbit-pro-x',
    runScripts: 'outside-only',
  });
  try {
    dom.window.fetch = params.portableFetch;
    Object.defineProperty(dom.window, 'navigation', {
      configurable: true,
      value: {
        currentEntry: { url: dom.window.location.href },
        addEventListener: () => undefined,
      },
    });
    dom.window.eval(params.clientCode);
    const waitFor = async <T>(
      probe: () => T | null | undefined
    ): Promise<T> => {
      for (let i = 0; i < 60; i++) {
        const found = probe();
        if (found) return found;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error('Timed out waiting for hydrated PDP state');
    };
    await waitFor(() => {
      const btn = [...dom.window.document.querySelectorAll('button')].find(
        (b) => b.textContent?.includes('Obsidian')
      );
      if (!btn) return null;
      if (btn.getAttribute('aria-pressed') !== 'true') btn.click();
      return btn.getAttribute('aria-pressed') === 'true' ? btn : null;
    });
    (
      dom.window.document.querySelector(
        'button[aria-label="Increase quantity"]'
      ) as HTMLButtonElement | null
    )?.click();
    await waitFor(() =>
      dom.window.document.querySelector(
        'output[aria-label="Selected quantity"]'
      )?.textContent === '2'
        ? true
        : null
    );
    [...dom.window.document.querySelectorAll('button')]
      .find((b) => b.textContent?.includes('Checkout on Baci'))
      ?.click();
    return await waitFor(
      () =>
        dom.window.document.querySelector('[data-testid="handoff-url"]')
          ?.textContent
    );
  } finally {
    dom.window.close();
  }
}
