import { describe, expect, it } from 'vitest';
import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import { evaluateSellerSkuPage } from './evaluate-seller-sku-page';

const shopId = retrievedProduct.shop.id;
const [variation] = retrievedProduct.variations;
const sellerSku = variation.sellerSku;

function terminalPage(products: unknown[] = []) {
  return { products, isLastPage: true, nextToken: null };
}

describe('evaluateSellerSkuPage', () => {
  it('blocks a byte-exact variation match even on a nonterminal page without target-client evidence', () => {
    const product = {
      ...retrievedProduct,
      variations: [{ ...variation, businessClients: [] }],
    };
    expect(
      evaluateSellerSkuPage(
        { products: [product], isLastPage: false, nextToken: 'next' },
        { shopId, sellerSku, seenTokens: new Set() }
      )
    ).toEqual({ status: 'found' });
  });

  it.each([
    sellerSku.trim(),
    sellerSku.toLowerCase(),
    retrievedProduct.parentSku,
  ])('does not treat %j as the exact variation SKU', (requestedSku) => {
    expect(
      evaluateSellerSkuPage(terminalPage([retrievedProduct]), {
        shopId,
        sellerSku: requestedSku,
        seenTokens: new Set(),
      })
    ).toEqual({ status: 'exhausted' });
  });

  it('continues with the exact opaque token after an empty nonterminal page', () => {
    expect(
      evaluateSellerSkuPage(
        { products: [], isLastPage: false, nextToken: ' next/+&= ' },
        { shopId, sellerSku, seenTokens: new Set(['prior']) }
      )
    ).toEqual({ status: 'continue', nextToken: ' next/+&= ' });
  });

  it('preserves an opaque multibyte cursor at exactly 2048 UTF-8 bytes', () => {
    const nextToken = ` ${'é'.repeat(1021)}😀 `;
    expect(
      evaluateSellerSkuPage(
        { products: [], isLastPage: false, nextToken },
        { shopId, sellerSku, seenTokens: new Set() }
      )
    ).toEqual({ status: 'continue', nextToken });
  });

  it.each([
    ['2049 UTF-8 bytes', `${'é'.repeat(1024)}x`],
    ['an embedded NUL', 'before\0after'],
    ['an unpaired high surrogate', 'before\ud800after'],
    ['an unpaired low surrogate', 'before\udc00after'],
  ])('rejects a nonterminal cursor with %s', (_, nextToken) => {
    expect(
      evaluateSellerSkuPage(
        { products: [], isLastPage: false, nextToken },
        { shopId, sellerSku, seenTokens: new Set() }
      )
    ).toEqual({ status: 'inconclusive' });
  });

  it('exhausts a valid empty terminal page without following an unused token', () => {
    expect(
      evaluateSellerSkuPage(
        { ...terminalPage(), nextToken: 'unused' },
        { shopId, sellerSku, seenTokens: new Set(['prior']) }
      )
    ).toEqual({ status: 'exhausted' });
  });

  it('ignores a terminal token that is not a usable continuation', () => {
    expect(
      evaluateSellerSkuPage(
        { ...terminalPage(), nextToken: 'unused\0' },
        { shopId, sellerSku, seenTokens: new Set() }
      )
    ).toEqual({ status: 'exhausted' });
  });

  it.each([
    null,
    '',
    '   ',
    'prior',
    'current',
  ])('does not exhaust a nonterminal page with unusable or repeated token %j', (nextToken) => {
    expect(
      evaluateSellerSkuPage(
        { products: [], isLastPage: false, nextToken },
        { shopId, sellerSku, seenTokens: new Set(['prior', 'current']) }
      )
    ).toEqual({ status: 'inconclusive' });
  });

  it.each([
    null,
    '   ',
    'current',
  ])('fails closed on nonterminal cursor %j even alongside an exact match', (nextToken) => {
    expect(
      evaluateSellerSkuPage(
        { products: [retrievedProduct], isLastPage: false, nextToken },
        { shopId, sellerSku, seenTokens: new Set(['current']) }
      )
    ).toEqual({ status: 'inconclusive' });
  });

  it('does not equate differently spaced opaque tokens', () => {
    expect(
      evaluateSellerSkuPage(
        { products: [], isLastPage: false, nextToken: ' current ' },
        { shopId, sellerSku, seenTokens: new Set(['current']) }
      )
    ).toEqual({ status: 'continue', nextToken: ' current ' });
  });

  it('rejects a wrong-shop product even after a same-shop exact match', () => {
    const wrongShopProduct = {
      ...retrievedProduct,
      shop: { id: 'b2aa5656-3171-4451-a13c-220bbe6dafcd' },
    };
    expect(
      evaluateSellerSkuPage(
        terminalPage([retrievedProduct, wrongShopProduct]),
        {
          shopId,
          sellerSku,
          seenTokens: new Set(),
        }
      )
    ).toEqual({ status: 'inconclusive' });
  });

  it.each([
    undefined,
    { products: [], nextToken: null },
    { products: [], isLastPage: 'true', nextToken: null },
    terminalPage([{ ...retrievedProduct, variations: [{}] }]),
    terminalPage([{ ...retrievedProduct, variations: [] }]),
    terminalPage([
      {
        ...retrievedProduct,
        shop: { id: 'b2aa5656-3171-4451-a13c-220bbe6dafcd' },
      },
    ]),
  ])('does not exhaust malformed or out-of-shop evidence %#', (page) => {
    expect(
      evaluateSellerSkuPage(page, { shopId, sellerSku, seenTokens: new Set() })
    ).toEqual({ status: 'inconclusive' });
  });

  it('does not exhaust an unscoped or empty lookup', () => {
    expect(
      evaluateSellerSkuPage(terminalPage(), {
        shopId: '',
        sellerSku,
        seenTokens: new Set(),
      })
    ).toEqual({ status: 'inconclusive' });
    expect(
      evaluateSellerSkuPage(terminalPage(), {
        shopId,
        sellerSku: '',
        seenTokens: new Set(),
      })
    ).toEqual({ status: 'inconclusive' });
  });
});
