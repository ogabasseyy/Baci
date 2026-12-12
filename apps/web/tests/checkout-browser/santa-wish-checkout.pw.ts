import { buildCartSnapshot } from '../../src/lib/cart/pricing';
import type {
  RawCartLine,
  RawCartState,
} from '../../src/lib/cart/repository-envelope';
import { computeEligibleLineDiscount } from '../../src/lib/checkout/eligible-line-discount';
import { cartItem, merchant } from './fixtures';
import { expect, test } from './network';
import { seedCheckout } from './setup';

const MEDIA_TYPE = 'application/vnd.baci.santa-offer+json';
const MERCHANT_SLUG = 'ogabassey';
const CART_ID = '22222222-2222-4222-8222-222222222222';
const LINE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const SESSION_ID = '55555555-5555-4555-8555-555555555555';
const OFFER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002';
const OFFER_PRICE = 98500;
const CATALOG_MINOR = cartItem.price * 100;
const OFFER_MINOR = OFFER_PRICE * 100;
const product = {
  ...cartItem,
  slug: 'checkout-test-phone',
  merchant_id: merchant.id,
  images: ['/phone.svg'],
  max_discount_percentage: 2,
  sku: 'TEST-SKU-1',
};
const quote = `Santa's price for ${product.name} is ₦98,500.`;

test('the verified Santa quote is the same price in cart and checkout', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seedCheckout(page, { emptyCart: true });

  const cart: RawCartState = {
    cartId: CART_ID,
    checkoutSessionId: null,
    currency: 'NGN',
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    lines: [],
    merchantId: merchant.id,
    replayed: false,
    state: 'active',
    version: 3,
  };
  const makeCartResponse = () => {
    const result = buildCartSnapshot(cart);
    return { cart: result.snapshot, warnings: result.warnings };
  };
  let addRequests = 0;
  let checkoutReviews = 0;
  const rejectedWrites: string[] = [];

  await page.addInitScript((cartId: string) => {
    localStorage.setItem(
      'baci-cart-ogabassey-shared-import',
      JSON.stringify({
        cartId,
        importedAt: new Date().toISOString(),
        lineCount: 0,
      })
    );
  }, CART_ID);
  // Serve placeholders for images referenced by Santa's production UI.
  await page.route('**/african-santa-head.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
    })
  );
  await page.route('http://127.0.0.1:54329/rest/v1/products*', (route) =>
    route.fulfill({ json: [product] })
  );
  await page.route('**/api/chat/santa', async (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().headers().accept).toBe(MEDIA_TYPE);
    await route.fulfill({
      contentType: MEDIA_TYPE,
      headers: { 'x-baci-santa-merchant-slug': MERCHANT_SLUG },
      body: JSON.stringify({
        reply: quote,
        offers: [
          {
            santaOfferId: OFFER_ID,
            productId: product.id,
            slug: product.slug,
            name: product.name,
            catalogPrice: product.price,
            grantedPrice: OFFER_PRICE,
            currency: 'NGN',
            expiresAt: cart.expiresAt,
          },
        ],
      }),
    });
  });
  await page.route('**/api/chat/santa/product', (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({
      name: product.name,
      productId: product.id,
      santaOfferId: OFFER_ID,
      catalogPrice: product.price,
      grantedPrice: OFFER_PRICE,
    });
    return route.fulfill({
      headers: { 'x-baci-santa-merchant-slug': MERCHANT_SLUG },
      json: { product, currency: 'NGN' },
    });
  });
  await page.route(/\/api\/storefront\/cart(?:\?.*)?$/, (route) => {
    expect(route.request().method()).toBe('GET');
    return route.fulfill({ json: makeCartResponse() });
  });
  await page.route(/\/api\/storefront\/cart\/commands(?:\?.*)?$/, (route) => {
    addRequests += 1;
    expect(route.request().method()).toBe('POST');
    const request = route.request().postDataJSON() as {
      command: { negotiatedUnitPriceMinor: number };
    };
    expect(request).toMatchObject({
      expectedVersion: 3,
      command: {
        type: 'add',
        isSantaOffer: true,
        santaOfferId: OFFER_ID,
        item: { productId: product.id },
        quantity: 1,
        negotiatedUnitPriceMinor: OFFER_MINOR,
        negotiationStatus: 'accepted',
      },
    });
    const line: RawCartLine = {
      id: LINE_ID,
      isSantaOffer: true,
      productId: product.id,
      available: true,
      quantity: 1,
      unitPriceMinor: CATALOG_MINOR,
      negotiatedUnitPriceMinor: request.command.negotiatedUnitPriceMinor,
      negotiationStatus: 'accepted',
      negotiationInvalidated: false,
      assuranceRate: null,
      condition: null,
      hasAssurance: false,
      manageStock: false,
      options: {},
      stockQty: 10,
      variantId: null,
      voucherAwardId: null,
      voucherToken: null,
    };
    cart.lines = [line];
    cart.version += 1;
    return route.fulfill({ json: makeCartResponse() });
  });
  await page.route(/\/api\/storefront\/cart\/checkout(?:\?.*)?$/, (route) => {
    checkoutReviews += 1;
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toMatchObject({
      cartId: CART_ID,
      expectedVersion: 4,
    });
    const [line] = makeCartResponse().cart.lines;
    expect(line.isSantaOffer).toBe(true);
    expect(line.quantity).toBe(1);
    expect(line.catalogUnitPriceMinor).toBe(CATALOG_MINOR);
    expect(line.unitPriceMinor).toBe(OFFER_MINOR);
    // Apply the same pure negotiation policy used before an order is made.
    const discount = computeEligibleLineDiscount([
      {
        productId: product.id,
        variantId: null,
        catalogUnitPrice: product.price,
        clientUnitPrice: line.unitPriceMinor / 100,
        quantity: line.quantity,
        negotiable: true,
        vatCategoryCode: 'S',
        vatRate: 7.5,
      },
    ]);
    expect(discount.rejectionCode).toBeNull();
    const allocation = discount.lineDiscounts?.[0];
    expect(allocation?.merchandiseDiscount).toBe(1500);
    const effectiveUnitPriceMinor =
      CATALOG_MINOR - Math.round((allocation?.merchandiseDiscount ?? 0) * 100);
    expect(effectiveUnitPriceMinor).toBe(OFFER_MINOR);
    return route.fulfill({
      headers: { date: new Date().toUTCString() },
      json: {
        replayed: false,
        databaseNow: new Date().toISOString(),
        sessionExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        sessionReused: false,
        snapshot: {
          cartId: CART_ID,
          cartVersion: cart.version,
          checkoutSessionId: SESSION_ID,
          estimates: {
            currency: 'NGN',
            lineCount: 1,
            subtotalMinor: effectiveUnitPriceMinor,
            unavailableCount: 0,
          },
          generation: 1,
          lines: [
            {
              ...cart.lines[0],
              effectiveUnitPriceMinor,
              lastUnitPriceMinor: CATALOG_MINOR,
              priceChanged: false,
              productName: product.name,
              unavailableReason: null,
              validatedUnitPriceMinor: CATALOG_MINOR,
            },
          ],
          merchantId: merchant.id,
        },
      },
    });
  });
  await page.route(/\/api\/(orders|payments)(?:\/|\?|$)/, (route) => {
    if (route.request().method() === 'GET') return route.fallback();
    rejectedWrites.push(route.request().url());
    return route.abort('blockedbyclient');
  });

  await page.goto('/santa-wish-checkout');
  await page.getByRole('button', { name: 'Chat with Santa' }).click();
  await page
    .getByRole('textbox', { name: 'Type your message to Santa' })
    .fill('I wish for the checkout test phone.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText(quote, { exact: true })).toBeVisible();

  const cartSummary = page.getByRole('region', { name: 'Santa wish cart' });
  await expect(cartSummary.getByRole('definition')).toHaveText('₦98,500');
  const proceed = cartSummary.getByRole('button', {
    name: 'Proceed to Checkout',
    exact: true,
  });
  await expect(proceed).toBeVisible();
  await cartSummary.getByRole('button', { name: 'Review checkout' }).click();
  const review = page.getByRole('region', {
    name: 'Authoritative checkout review',
  });
  await expect(review.getByText(/1 × ₦98,500/)).toBeVisible();

  await proceed.click();
  const summary = page.getByRole('heading', { name: 'Order Summary' });
  await expect(summary).toBeVisible();
  await expect(page.getByLabel('Discount code')).toHaveCount(0);
  await expect(page.getByPlaceholder('Enter discount code')).toHaveCount(0);
  const desktopSummary = summary.locator('..');
  await expect(
    desktopSummary.getByText(product.name, { exact: true })
  ).toBeVisible();
  await expect(desktopSummary.getByText(/^₦98,500(?:\.00)?$/)).toHaveCount(2);
  expect(addRequests).toBe(1);
  expect(checkoutReviews).toBe(1);
  expect(rejectedWrites).toEqual([]);
});
