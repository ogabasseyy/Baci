'use client';
import {useConfirmedChatAdd} from './use-confirmed-chat-add';
import type { Route } from 'next';
import Link from 'next/link';
import { useContext, useEffect, useRef, useState } from 'react';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import { useCart } from '@/hooks/cart';
import { sameVariantImage } from '@/hooks/cart/same-variant-image';
import { AUTO_FRACTION_OPTIONS } from '@/lib/currency';
import {
  formatMerchantCurrency,
  type MerchantCurrencySource,
  resolveMerchantCurrencyConfig,
} from '@/lib/resolve-merchant-currency';
import type { StorefrontAgentUiProduct } from '@/schemas/storefront-agent-ui-contract';
import { DirectChoiceContext } from './direct-choice-context';
import { directCartProduct } from './direct-cart-product';
import { toCartSelection } from './direct-cart-selection';
import { attribute } from './direct-option-attribute';
import { variantChoices } from './direct-variant-choices';
import type { DirectOption } from './read-direct-options';
import { sameConfiguration } from './same-direct-configuration';
import { selectVariant } from './select-direct-variant';

type Props = {
  product: StorefrontAgentUiProduct;
  merchant: MerchantCurrencySource & { id: string; slug: string };
  href: Route;
};
const button =
  'min-h-10 rounded-lg border border-store-border px-3 text-sm disabled:opacity-50';
const missing =
  'This selection is no longer available. Choose another option or view the product.';

export function DirectProductCard({ product, merchant, href }: Props) {
  const cartContext=useCart();
  const { addToCart, isHydrated, merchantSlug } = cartContext;
  const onChoice = useContext(DirectChoiceContext);
  function choose(option: Pick<DirectOption,'id'|'image'|'price'> | undefined, started = performance.now()) {
    if (!option) return;
    select(option.id);
    if (product.slug) {
      onChoice?.({ id: product.id, name: product.name, slug: product.slug, variantId: option.id, price: option.price, imageUrl: option.image ?? null }, started);
    }
  }
  const [expanded, expand] = useState(false);
  const [loaded, setVariants] = useState<DirectOption[]>();
  const variants = loaded ?? [];
  const [selectedId, select] = useState(product.selection?.variant_id);
  const [checking, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const {saving,track,confirm}=useConfirmedChatAdd(cartContext,setNotice);
  const busy=checking||saving;
  const active = useRef(false);
  const pending = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const current = variants.find((v) => v.id === selectedId);
  // Keep the initial photo through a failed check only for its original SKU.
  // A successful lookup supersedes that photo even when it returns no match.
  const showOriginal = !selectedId ||
    (!loaded && selectedId === product.selection?.variant_id);
  const price = current?.price ?? (showOriginal && selectedId ? product.price : undefined);
  const image = showOriginal ? product.imageUrl : current?.image;
  const available = variants.filter((v) => v.availability === 'in_stock');
  const currency = resolveMerchantCurrencyConfig(merchant).code;
  const canAdd = merchantSlug === merchant.slug && isHydrated;
  const ready = useRef({ canAdd, addToCart,track,confirm });
  useEffect(() => {
    ready.current = { canAdd, addToCart,track,confirm };
  }, [canAdd, addToCart,track,confirm]);

  async function refresh(add: boolean) {
    if (pending.current || !product.slug) return;
    const started = performance.now();
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      const { readDirectOptions } = await import('./read-direct-options');
      if (!active.current) return;
      const options = await readDirectOptions(
        product.id,
        product.slug,
        merchant.id,
        currency
      );
      if (!active.current) return;
      setVariants(options);
      // Opening a general card is not a purchase choice. Let the shopper
      // pick a complete combination before enabling individual edits.
      if (!selectedId && options.some((v) => v.availability === 'in_stock')) return;
      const chosen = options.find((v) => v.id === selectedId);
      if (
        chosen?.unverified ||
        (!selectedId && !chosen && options.some((v) => v.unverified))
      ) {
        setNotice(
          'Could not verify stock for this configuration. Please try again or view the product.'
        );
        if (!selectedId) select(options.find((v) => v.unverified)?.id);
        return;
      }
      if (chosen?.availability !== 'in_stock') {
        setNotice(missing);
        return;
      }
      if (!add) choose(chosen, started);
      if (!add) return;
      if (!current || !ready.current.canAdd) {
        setNotice('Nothing was added. Check your cart and try again.');
        return;
      }
      if (chosen.mediaIncomplete) {
        setNotice(
          'Could not verify the colour image. Try again or view the product.'
        );
        return;
      }
      if (chosen.price !== current.price) {
        setNotice('The price changed. Please review it before adding.');
        return;
      }
      const imageChanged = !sameVariantImage(chosen.image, current.image);
      if (imageChanged || !sameConfiguration(chosen, current)) {
        setNotice(
          imageChanged
            ? 'The image changed. Please review your selection.'
            : 'The options changed. Please review your selection.'
        );
        return;
      }
      const line = directCartProduct(product, product.slug, chosen);
      if (ready.current.addToCart(line, 1, toCartSelection(chosen,ready.current.confirm)) === 'rejected') {
        // Displayed lines can include previews from other tabs. Only the cart
        // owner knows why an add failed, so avoid diagnosing from that preview.
        setNotice(
          'Could not add this option. Check the quantity. If the price or photo changed, remove this option from your cart and add it again.'
        );
        return;
      }
      choose(chosen, started);
      ready.current.track(line.id,chosen.id);
    } catch {
      if (active.current && !add) setVariants(undefined);
      if (active.current)
        setNotice(
          'Could not check current options. Try again or view the product.'
        );
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }
  return (
    <article
      aria-label={product.name}
      className="space-y-3 rounded-xl border border-store-border p-3"
    >
      <div className="flex items-center gap-3">
        {image && (
          <CdnFormatImage
            src={image}
            alt={product.name}
            width={64}
            height={64}
            sizes="64px"
            className="size-16 rounded-lg object-contain"
          />
        )}
        <div>
          <p className="text-sm font-semibold">{product.name}</p>
          <p
            className="text-sm font-semibold text-store-primary"
            aria-live="polite"
          >
            {price !== undefined
              ? formatMerchantCurrency(price, merchant, AUTO_FRACTION_OPTIONS)
              : 'Choose options to see the price'}
          </p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <Link href={href} className="text-sm underline">
          View product
        </Link>
        <button
          type="button"
          className={button}
          disabled={busy}
          aria-expanded={expanded}
          onClick={() => {
            expand(!expanded);
            if (!expanded) void refresh(false);
          }}
        >
          Options
        </button>
      </div>
      {expanded && (
        <div className="space-y-2">
          {busy && <p role="status">Checking availability…</p>}
          {(selectedId || !available.length ? variantChoices(variants) : []).map(({ label, values }) => (
            <fieldset key={label} disabled={busy}>
              <legend className="mb-1 text-xs font-semibold capitalize">
                {label}
              </legend>
              <div className="flex flex-wrap gap-1">
                {values.map((value) => {
                  const match = selectVariant(variants, current, label, value);
                  return (
                    <button
                      type="button"
                      key={value}
                      disabled={!match}
                      aria-pressed={
                        !!current && attribute(current, label) === value
                      }
                      className={
                        button +
                        ' capitalize aria-pressed:border-store-primary aria-pressed:bg-store-primary/10'
                      }
                      onClick={() => {
                        if (match) {
                          choose(match);
                          setNotice('');
                        }
                      }}
                    >
                      {value.replaceAll('_', ' ')}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
          {available.length > 0 && (
            <label className="block text-xs">
              Available configurations
              <select
                aria-label="Available configurations"
                className="mt-1 block min-h-10 w-full max-w-full rounded-lg border bg-store-background text-sm"
                value={current?.availability === 'in_stock' ? current.id : ''}
                disabled={busy}
                onChange={(e) => {
                  choose(available.find((option) => option.id === e.target.value));
                  setNotice('');
                }}
              >
                <option disabled value="">
                  Select a configuration
                </option>
                {available.map((v) => (
                  <option key={v.id} value={v.id}>
                    {[
                      ...Object.values(v.attributes),
                      v.condition?.replaceAll('_', ' '),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!busy && !canAdd && current?.availability === 'in_stock' && (
            <p role="status" className="text-sm">
              {isHydrated
                ? 'Your cart is unavailable for this store. View the product to continue.'
                : 'Loading your cart…'}
            </p>
          )}
          {current?.availability === 'in_stock' && current.managed && current.stock === null && (
            <p className="text-sm">Chat allows one unit per cart for this option. Contact support for more.</p>
          )}
          {notice && (
            <p role="status" className="text-sm">
              {notice}
            </p>
          )}
          {current?.availability === 'in_stock' && (
            <button
              className="min-h-11 w-full rounded-lg bg-store-primary text-sm font-semibold text-store-primary-text disabled:opacity-50"
              type="button"
              disabled={busy || !canAdd}
              onClick={() => void refresh(true)}
            >
              {saving?'Saving to cart…':'Add to cart'}
            </button>
          )}
        </div>
      )}
    </article>
  );
}
