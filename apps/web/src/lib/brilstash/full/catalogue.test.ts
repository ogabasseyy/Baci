import { describe, expect, it } from 'vitest';
import { digestBrilStashPayload } from '../catalogue-snapshot';
import { fullFixture } from './fixture';
import { createFullFeed } from './serve';
import { stageFullCatalogue } from './stage';
import { verifyFullFeed } from './verify';

describe('expanded BrilStash catalogue', () => {
  it('preserves the exact pilot and stages deterministic, selection-specific listings', () => {
    const input = fullFixture(102);
    const a = stageFullCatalogue(input);
    const b = stageFullCatalogue({ ...input, rows: [...input.rows].reverse() });
    expect(a).toEqual(b);
    expect(a.products).toHaveLength(109);
    expect(a.products).toEqual(expect.arrayContaining(input.pilot));
    const phone = a.products.find((p) => p.title.includes('Midnight'));
    expect(phone).toMatchObject({
      category: 'Phones & Tablets',
      stock_quantity: 100,
      price_naira: 250000,
    });
    expect(phone?.product_url).toContain('variantId=');
    expect(phone?.description).toContain('128GB');
    expect(phone?.description).not.toContain('Warranty');
    expect(JSON.stringify(a.products)).not.toContain('secret-cost');
  });
  it('excludes below-floor, ambiguous, missing media, unknown categories and untracked sources', () => {
    const input = fullFixture(6);
    const [low, missing, unknown, untracked, one, two] = input.rows;
    if (!low || !missing || !unknown || !untracked || !one || !two)
      throw Error();
    low.price = 249999.99;
    missing.images = [];
    unknown.category = 'Other';
    untracked.inventory = null;
    untracked.onDemand = false;
    two.parent = one.parent;
    two.attributes = one.attributes;
    const result = stageFullCatalogue(input);
    expect(result.products).toHaveLength(7);
    expect(result.belowFloor).toBe(1);
    expect(result.rejected.map((r) => r.code).sort()).toEqual([
      'ambiguous_selection',
      'ambiguous_selection',
      'missing_images',
      'unavailable_stock',
      'unmapped_category',
    ]);
  });
  it('fails closed on truncation, a changed pilot, wrong scope and disappearing sources', () => {
    const input = fullFixture(3);
    const first = stageFullCatalogue(input);
    expect(() => stageFullCatalogue({ ...input, rows: [] })).toThrow();
    expect(() =>
      stageFullCatalogue({ ...input, pilot: input.pilot.slice(1) })
    ).toThrow();
    expect(() =>
      stageFullCatalogue({ ...input, merchantId: input.installationId })
    ).toThrow();
    expect(() => stageFullCatalogue(fullFixture(2), first)).toThrow();
    expect(() =>
      stageFullCatalogue({
        ...input,
        pilot: input.pilot.map((p) => ({ ...p, price_naira: 999999 })),
      })
    ).toThrow();
  });
  it('keeps explicit zero units and rejects identity changes across refreshes', () => {
    const input = fullFixture(1);
    const row = input.rows[0];
    if (!row) throw Error();
    row.inventory = 0;
    row.onDemand = false;
    const first = stageFullCatalogue(input);
    expect(first.products.some((p) => p.stock_quantity === 0)).toBe(true);
    row.price = 410000;
    const second = stageFullCatalogue(input, first);
    expect(second.products.map((p) => p.external_id)).toEqual(
      first.products.map((p) => p.external_id)
    );
    row.attributes.storage = '256GB';
    expect(() => stageFullCatalogue(input, first)).toThrow();
  });
  it('reads every page, verifies all wire fields and rejects mixed or truncated responses', async () => {
    const stage = stageFullCatalogue(fullFixture(4001));
    const token = 'x'.repeat(43);
    const serve = createFullFeed(stage, token);
    expect(await verifyFullFeed(stage, token, serve)).toEqual({
      products: 4008,
      pages: 41,
    });
    for (const change of ['item', 'digest', 'pages', 'missing']) {
      await expect(
        verifyFullFeed(stage, token, async (req) => {
          const response = await serve(req);
          if (!req.url.includes('page=2&')) return response;
          const rows = await response.json();
          if (change === 'item') rows[0].price_naira++;
          if (change === 'missing') rows.pop();
          if (change === 'digest')
            response.headers.set('X-Catalogue-Digest', '0'.repeat(64));
          if (change === 'pages') response.headers.set('X-Total-Pages', '1');
          return Response.json(rows, { headers: response.headers });
        })
      ).rejects.toThrow();
    }
  }, 30000);
  it('requires authentication, the fixed path and the partner floor and pins the snapshot', async () => {
    const stage = stageFullCatalogue(fullFixture(1));
    const token = 'a'.repeat(43);
    const serve = createFullFeed(stage, token);
    const get = (
      q: string,
      key = token,
      path = '/partners/yield/brilpay/products',
      pin?: string
    ) =>
      serve(
        new Request(`http://127.0.0.1${path}?${q}`, {
          headers: {
            Authorization: `Bearer ${key}`,
            ...(pin ? { 'X-Catalogue-Digest': pin } : {}),
          },
        })
      );
    const q = 'page=1&limit=7&min_price=250000';
    expect((await get(q, 'b'.repeat(43))).status).toBe(401);
    expect((await get(q, token, '/other')).status).toBe(404);
    for (const bad of [
      'page=1',
      `${q}&page=1`,
      `${q}&unknown=1`,
      q.replace('=7', '=101'),
      q.replace('250000', '0'),
    ])
      expect((await get(bad)).status).toBe(400);
    stage.products.pop();
    const continuation = q.replace('page=1', 'page=2');
    expect((await get(continuation)).status).toBe(200);
    const page = await get(continuation, token, undefined, stage.digest);
    expect(page.headers.get('X-Total-Count')).toBe('8');
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    expect(await page.json()).toHaveLength(1);
    expect(() => createFullFeed(stage, token)).toThrow();
  });
});

it('binds exclusion diagnostics and the projected category to the stage', () => {
  const input = fullFixture(2);
  const stage = stageFullCatalogue(input);
  expect(() =>
    createFullFeed({ ...stage, belowFloor: 9 }, 'a'.repeat(43))
  ).toThrow();
  expect(() =>
    createFullFeed(
      {
        ...stage,
        rejected: [{ sourceRef: 'unrelated', code: 'missing_images' }],
      },
      'a'.repeat(43)
    )
  ).toThrow();
});
it('includes the parent and alternate offers only when independently selectable', () => {
  const input = fullFixture(3);
  const [parent, alternate, copy] = input.rows;
  if (!parent || !alternate || !copy) throw Error();
  parent.kind = 'product';
  parent.id = parent.parent;
  for (const row of [alternate, copy]) {
    row.parent = parent.parent;
    row.slug = parent.slug;
    row.kind = 'offer';
    row.onDemand = false;
    row.inventory = 5;
  }
  alternate.condition = 'used';
  const stage = stageFullCatalogue(input);
  expect(stage.products).toHaveLength(9);
  expect(
    stage.products.find((p) => p.stock_quantity === 5)?.product_url
  ).toContain(`offer_id=${alternate.id}`);
  expect(stage.rejected[0]?.code).toBe('not_sellable');
});
it('distinguishes laptop processors in titles without including private fields', () => {
  const input = fullFixture(2);
  const [a, b] = input.rows;
  if (!a || !b) throw Error();
  b.parent = a.parent;
  b.slug = a.slug;
  a.category = b.category = 'Laptops';
  a.attributes.processor = 'i5';
  b.attributes.processor = 'i7';
  const stage = stageFullCatalogue(input);
  expect(
    stage.products
      .filter((p) => p.category === 'Laptops & Computers')
      .map((p) => p.title)
      .some((t) => t.includes('i5'))
  ).toBe(true);
});

it('allows reapproved pilot prices without losing the prior assortment guard', () => {
  const input = fullFixture(2);
  const prior = stageFullCatalogue(input);
  input.pilot = input.pilot.map((p) => ({ ...p, price_naira: 290000 }));
  input.pilotDigest = digestBrilStashPayload(input.pilot);
  expect(stageFullCatalogue(input, prior).products).toHaveLength(9);
  expect(() =>
    stageFullCatalogue({ ...input, rows: [], count: 0 }, prior)
  ).toThrow();
  input.pilot = input.pilot.map((p) => ({ ...p, title: 'Replaced' }));
  input.pilotDigest = digestBrilStashPayload(input.pilot);
  expect(() => stageFullCatalogue(input, prior)).toThrow();
});
it('cancels an oversized preview before consuming the remaining chunks', async () => {
  const stage = stageFullCatalogue(fullFixture(1));
  const token = 'a'.repeat(43);
  const serve = createFullFeed(stage, token);
  let cancelled = false;
  await expect(
    verifyFullFeed(stage, token, (req) => {
      const stream = new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array(262145));
        },
        cancel() {
          cancelled = true;
        },
        pull(c) {
          c.enqueue(new Uint8Array(1));
          c.close();
        },
      });
      return new Response(stream, { headers: serve(req).headers });
    })
  ).rejects.toThrow();
  expect(cancelled).toBe(true);
});
it.each([
  'series',
  'band',
  'configuration',
  'charging_case',
  'glass',
  'touchbar',
  'keyboard',
  'warranty',
  'form_factor',
  'display_type',
  'chip_configuration',
])('distinguishes exact %s selections in both titles and descriptions', (key) => {
  const input = fullFixture(2);
  const [a, b] = input.rows;
  if (!a || !b) throw Error();
  b.parent = a.parent;
  b.slug = a.slug;
  a.attributes[key] = 'Standard';
  b.attributes[key] = 'Premium';
  const stage = stageFullCatalogue(input);
  expect(stage.products).toHaveLength(9);
  expect(
    stage.products.some(
      (p) => p.title.includes('Premium') && p.description?.includes('Premium')
    )
  ).toBe(true);
});

it('does not duplicate a warranty label already present in a variant', () => {
  const input = fullFixture(1);
  const row = input.rows[0];
  if (!row) throw Error();
  row.attributes.warranty = '1-Year Warranty';
  const title = stageFullCatalogue(input).products.find((p) =>
    p.title.includes('Midnight')
  )?.title;
  expect(title).toContain('1-Year Warranty');
  expect(title).not.toMatch(/warranty warranty/i);
});
