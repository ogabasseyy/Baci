import type { CartSnapshot } from '@baci/shared/cart';
import { verifiedCartAddSchema } from '@/schemas/verified-cart-add';
import { getCartCookieEpoch } from './cart-cross-tab-lock';
import type {
  SharedCartIntent,
  SharedCartPendingEntry,
} from './shared-cart-state';

// One tab's first, single, verified SKU only. Never turn a display cache,
// customer credential, gift, negotiation or voucher into a new cart command.
export function verifiedCartJournal(scope: {
  merchantId: string;
  merchantSlug?: string | null;
}) {
  const { merchantId, merchantSlug } = scope;
  const key = `baci-first-sku-v1:${merchantSlug}:${merchantId}`;
  function read() {
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw || raw.length > 8192) return null;
      const item = verifiedCartAddSchema.parse(JSON.parse(raw));
      const age = Date.now() - item.createdAt;
      return item.merchantId === merchantId &&
        item.epoch === getCartCookieEpoch(merchantSlug) &&
        age >= 0 &&
        age < 300000
        ? item
        : null;
    } catch {
      return null;
    }
  }
  function save(input: unknown) {
    try {
      const raw = JSON.stringify(verifiedCartAddSchema.parse(input));
      if (raw.length <= 8192) sessionStorage.setItem(key, raw);
    } catch {
      /* Restricted storage still uses the normal confirmed cart path. */
    }
  }
  const binding = (cart: CartSnapshot) => ({
    cartId: cart.cartId,
    version: cart.version,
  });
  return {
    read,
    start(
      operationId: string,
      intent: SharedCartIntent,
      cart: CartSnapshot | null
    ) {
      if (
        !merchantSlug ||
        intent.kind !== 'add' ||
        intent.quantity !== 1 ||
        intent.attachments ||
        intent.input
      )
        return;
      const { product, options } = intent;
      if (
        options?.verifiedVariant !== true ||
        options.quizAwardId ||
        options.quizVoucherToken ||
        options.santaOffer ||
        options.offerId ||
        options.hasAssurance
      )
        return;
      save({
        operationId,
        merchantId,
        createdAt: Date.now(),
        epoch: getCartCookieEpoch(merchantSlug),
        productId: product.id,
        name: product.name,
        slug: product.slug,
        price: product.price,
        image: product.image,
        variantId: options.variantId,
        attributes: options.variantAttributes,
        condition: options.condition,
        binding: cart ? binding(cart) : null,
      });
    },
    bind(operationId: string, cart: CartSnapshot) {
      const item = read();
      if (item?.operationId === operationId && !item.binding)
        save({ ...item, binding: binding(cart) });
    },
    cancel(
      intent: Extract<SharedCartIntent, { kind: 'remove' | 'clear' }>,
      queue: SharedCartPendingEntry[]
    ) {
      const saved = read();
      if (!saved) return;
      const entry = queue.find((v) => v.operationId === saved.operationId);
      if (
        intent.kind === 'clear' ||
        (intent.target.kind === 'temp' &&
          entry?.intent.kind === 'add' &&
          entry.intent.tempId === intent.target.tempId)
      )
        this.clear(saved.operationId);
    },
    clear(operationId: string) {
      try {
        if (read()?.operationId === operationId) sessionStorage.removeItem(key);
      } catch {
        /* Unavailable storage. */
      }
    },
  };
}
