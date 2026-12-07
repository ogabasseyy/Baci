'use client';

import { AlertTriangle, Check, Plus, ShieldCheck, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { Product } from '@/lib/products';

const PROTECTIVE_ACCESSORY_PATTERN =
  /screen\s*(?:guard|protector)|tempered\s*glass|\b(?:case|pouch|cover|sleeve)\b/i;

export function selectProtectiveAccessories(
  products: readonly Product[]
): Product[] {
  const inStock = products.filter(
    (product) =>
      Number(product.price) > 0 &&
      !product.has_variants &&
      (!product.manage_stock || Number(product.stock ?? 1) > 0)
  );
  const protective = inStock.filter((product) =>
    PROTECTIVE_ACCESSORY_PATTERN.test(
      `${product.name} ${product.category ?? ''} ${product.description ?? ''}`
    )
  );
  const others = inStock.filter((product) => !protective.includes(product));
  return [...protective, ...others].slice(0, 3);
}

interface AssuranceOptOutModalProps {
  isOpen: boolean;
  itemName: string;
  merchantId?: string;
  existingCartProductIds?: string[];
  onKeepAssurance: () => void;
  onConfirmOptOut: () => void;
  onAddAccessory: (product: Product) => void;
}

export function AssuranceOptOutModal({
  isOpen,
  itemName,
  merchantId,
  existingCartProductIds = [],
  onKeepAssurance,
  onConfirmOptOut,
  onAddAccessory,
}: AssuranceOptOutModalProps) {
  const headingId = useId();
  const [accessories, setAccessories] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onKeepAssurance();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onKeepAssurance]);

  useEffect(() => {
    if (!(isOpen && merchantId)) {
      return;
    }

    const controller = new AbortController();
    let active = true;

    async function loadAccessories() {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/storefront/products?merchant_id=${encodeURIComponent(merchantId!)}&category=accessories&limit=12`,
          { signal: controller.signal }
        );
        const payload = res.ok
          ? ((await res.json()) as { products?: Product[] })
          : { products: [] };
        if (!active) return;
        const list = Array.isArray(payload.products) ? payload.products : [];
        setAccessories(selectProtectiveAccessories(list));
      } catch {
        if (!active) return;
        setAccessories([]);
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadAccessories();

    return () => {
      active = false;
      controller.abort();
    };
  }, [isOpen, merchantId]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
    >
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        className="absolute inset-0 bg-black/60 backdrop-blur-xs"
        onClick={onKeepAssurance}
      />

      <div className="relative w-full max-w-md rounded-2xl bg-store-background text-store-background-text border border-store-border shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 p-5 border-b border-store-border">
          <div className="flex items-start gap-3">
            <div className="size-10 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <AlertTriangle size={20} aria-hidden="true" />
            </div>
            <div>
              <h3 id={headingId} className="text-base font-bold leading-snug">
                Lose Screen &amp; Liquid Damage Coverage?
              </h3>
              <p className="text-xs opacity-75 mt-1 leading-relaxed">
                Removing <strong>Ogabassey Assurance</strong> means accidental
                drops, cracked screens, and liquid damage to{' '}
                <strong>{itemName}</strong> will not be covered.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onKeepAssurance}
            aria-label="Close protection warning"
            className="p-1.5 rounded-full hover:bg-black/5 opacity-70 hover:opacity-100 transition-opacity"
          >
            <X size={18} />
          </button>
        </div>

        {(loading || accessories.length > 0) && (
          <div className="p-5 bg-black/[0.02] border-b border-store-border space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide opacity-70">
              Protect it physically instead — add a guard or case
            </p>
            {loading ? (
              <div className="space-y-2" aria-busy="true">
                <div className="h-12 rounded-xl bg-black/5 animate-pulse" />
                <div className="h-12 rounded-xl bg-black/5 animate-pulse" />
              </div>
            ) : (
              <ul className="space-y-2">
                {accessories.map((accessory) => {
                  const isAdded = existingCartProductIds.includes(accessory.id);
                  const imageSrc =
                    accessory.image ||
                    accessory.imageLarge ||
                    accessory.images?.[0]?.url;

                  return (
                    <li
                      key={accessory.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-store-border bg-store-background p-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {imageSrc ? (
                          <img
                            src={imageSrc}
                            alt={accessory.name}
                            className="size-10 rounded-lg object-cover bg-black/5 shrink-0"
                          />
                        ) : (
                          <div className="size-10 rounded-lg bg-black/5 flex items-center justify-center shrink-0">
                            <ShieldCheck size={16} aria-hidden="true" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate">
                            {accessory.name}
                          </p>
                          <p className="text-xs opacity-75">
                            ₦{Number(accessory.price).toLocaleString('en-NG')}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isAdded}
                        onClick={() => onAddAccessory(accessory)}
                        className="shrink-0 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold border border-store-border hover:bg-black/5 disabled:opacity-60 transition-colors"
                      >
                        {isAdded ? (
                          <>
                            <Check size={13} aria-hidden="true" />
                            Added
                          </>
                        ) : (
                          <>
                            <Plus size={13} aria-hidden="true" />
                            Add
                          </>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <div className="p-5 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onKeepAssurance}
            className="w-full py-3 px-4 rounded-xl text-sm font-bold flex items-center justify-center gap-2 bg-store-primary text-store-primary-text hover:opacity-95 transition-opacity"
          >
            <ShieldCheck size={16} aria-hidden="true" />
            Keep Ogabassey Assurance
          </button>
          <button
            type="button"
            onClick={onConfirmOptOut}
            className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold border border-store-border opacity-80 hover:opacity-100 hover:bg-black/5 transition-colors"
          >
            Remove Protection Anyway
          </button>
        </div>
      </div>
    </div>
  );
}
