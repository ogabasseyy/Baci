import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';

const root = fileURLToPath(new URL('.', import.meta.url));
const canonical = 'https://ogabassey.com/cameras/example-camera';
const id = '0045a8d6-db48-4b9e-b3b9-e0c230a0602a';
const url = `${canonical}?variantId=${id}`;
const product = {
  '@type': 'Product',
  url,
  offers: { '@type': 'Offer', url, price: 95000 },
};

function group(rows) {
  const json = JSON.stringify({
    '@type': 'ProductGroup',
    url: canonical,
    hasVariant: rows,
  });
  return `<script type="application/ld+json">${json}</script>`;
}

test('document validation requires one unambiguous product group and selected offer', async (t) => {
  const mf = new Miniflare({
    compatibilityDate: '2026-07-22',
    modulesRoot: root,
    modules: [
      {
        type: 'ESModule',
        path: `${root}document-fixture.mjs`,
        contents: `
          import { isValidVariantDocument } from './variant-document.mjs';
          export default {
            async fetch(request) {
              const url = new URL(request.url);
              return Response.json(await isValidVariantDocument(
                await request.arrayBuffer(), url.searchParams.get('variantId'), url.origin + url.pathname
              ));
            }
          };
        `,
      },
      { type: 'ESModule', path: `${root}variant-document.mjs` },
    ],
  });
  t.after(() => mf.dispose());
  async function validate(markup) {
    const response = await mf.dispatchFetch(url, {
      method: 'POST',
      body: `<html><head><link rel="canonical" href="${canonical}">
        <meta name="robots" data-baci-variant="${id}" content="noindex, follow">
        ${markup}</head><body></body></html>`,
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const valid = group([product]);
  assert.equal(await validate(valid), true);
  assert.equal(await validate(valid + valid), false);
  assert.equal(await validate(group([product, product])), false);
  assert.equal(
    await validate(`${valid}<meta http-equiv="refresh" content="0">`),
    false
  );
});
