'use client';

import {
  findActiveAllowAllRule,
  findBrandAllowRule,
  formatAllProductsBanner,
  getPodCatalogMode,
  mergeVisibleBrandTargets,
  type PayOnDeliveryManagementState,
  type PayOnDeliveryRule,
  type PayOnDeliverySelectorItem,
} from '@baci/shared/contracts';
import {
  AlertTriangle,
  Check,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { searchPodTargets } from './pod-api';

interface PodQuickCatalogCardProps {
  merchantId?: string;
  state: PayOnDeliveryManagementState;
  busy: boolean;
  onAllowAllProducts: () => void;
  onSwitchToSelectedOnly: (allowAllRule: PayOnDeliveryRule) => void;
  onToggleBrandAllow: (
    brand: PayOnDeliverySelectorItem,
    existingRule: PayOnDeliveryRule | null
  ) => void;
  onAddException: () => void;
  onOpenRuleEditor: () => void;
}

const PRESSABLE_CLASS =
  'transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100';

export function PodQuickCatalogCard({
  merchantId,
  state,
  busy,
  onAllowAllProducts,
  onSwitchToSelectedOnly,
  onToggleBrandAllow,
  onAddException,
  onOpenRuleEditor,
}: PodQuickCatalogCardProps) {
  const mode = getPodCatalogMode(state.rules);
  const activeAllowAllRule = findActiveAllowAllRule(state.rules);
  const [brands, setBrands] = useState<PayOnDeliverySelectorItem[]>([]);
  const [loadingBrands, setLoadingBrands] = useState(false);
  const [brandLoadError, setBrandLoadError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [brandSearch, setBrandSearch] = useState('');

  useEffect(() => {
    void reloadTick;
    if (!merchantId) return;
    let cancelled = false;
    const trimmed = brandSearch.trim();
    const run = () => {
      setLoadingBrands(true);
      setBrandLoadError(false);
      void searchPodTargets({
        merchantId,
        targetType: 'brand',
        search: trimmed,
      })
        .then((items) => !cancelled && setBrands(items))
        .catch(() => {
          if (!cancelled) {
            setBrands([]);
            setBrandLoadError(true);
          }
        })
        .finally(() => !cancelled && setLoadingBrands(false));
    };
    const delayMs = trimmed ? 250 : 0;
    const timer = delayMs > 0 ? setTimeout(run, delayMs) : null;
    if (delayMs === 0) run();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [merchantId, brandSearch, reloadTick]);

  const showEmptyBanner =
    state.settings.masterEnabled && state.settings.activeAllowRuleCount === 0;

  const visibleBrands = mergeVisibleBrandTargets(brands, state.rules);

  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">Which products qualify?</CardTitle>
            <CardDescription>
              Tap brands directly to allow Pay on Delivery—changes save right
              away.
            </CardDescription>
          </div>
          <fieldset
            aria-label="Product eligibility mode"
            className="inline-flex rounded-lg border border-border bg-muted/40 p-1 self-start sm:self-auto"
          >
            {(['all', 'selected'] as const).map((option) => (
              <button
                key={option}
                type="button"
                disabled={busy}
                aria-pressed={mode === option}
                onClick={() => {
                  if (option === 'all' && mode !== 'all') onAllowAllProducts();
                  else if (option === 'selected' && activeAllowAllRule) {
                    onSwitchToSelectedOnly(activeAllowAllRule);
                  }
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${PRESSABLE_CLASS} ${
                  mode === option
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {option === 'all' ? 'All products' : 'Selected only'}
              </button>
            ))}
          </fieldset>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {showEmptyBanner && (
          <div
            role="status"
            className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="size-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p className="text-xs text-amber-950 dark:text-amber-100">
                Pay on Delivery is turned on, but no products are eligible yet.
                Tap a brand below or allow all products.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onAllowAllProducts}
              disabled={busy}
              className={`shrink-0 ${PRESSABLE_CLASS}`}
            >
              Allow all products
            </Button>
          </div>
        )}

        {mode === 'all' ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-4 py-3">
            <p className="text-sm text-emerald-900 dark:text-emerald-200">
              {formatAllProductsBanner(state.rules)}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={onAddException}
              className={`shrink-0 ${PRESSABLE_CLASS}`}
            >
              <SlidersHorizontal
                className="size-3.5 mr-1.5"
                aria-hidden="true"
              />
              Add exception
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Brands
              </span>
              {(brands.length > 8 || brandSearch.length > 0) && (
                <div className="relative w-full sm:w-56">
                  <Search
                    className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <Input
                    type="search"
                    value={brandSearch}
                    onChange={(event) => setBrandSearch(event.target.value)}
                    placeholder="Filter brands..."
                    aria-label="Filter brands"
                    className="h-8 pl-8 text-xs"
                  />
                </div>
              )}
            </div>

            {loadingBrands && visibleBrands.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                Loading brands...
              </div>
            ) : brandLoadError && visibleBrands.length === 0 ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs">
                <span className="text-destructive">
                  Couldn&apos;t load brands.
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setReloadTick((prev) => prev + 1)}
                  className={`h-7 px-2.5 text-xs ${PRESSABLE_CLASS}`}
                >
                  <RefreshCw className="size-3 mr-1" aria-hidden="true" />
                  Retry
                </Button>
              </div>
            ) : visibleBrands.length === 0 ? (
              <p className="text-xs text-muted-foreground py-1">
                {brandSearch
                  ? `No brands matching "${brandSearch}".`
                  : 'No brands found in your catalog yet.'}
              </p>
            ) : (
              <fieldset
                className="flex flex-wrap gap-2 border-0 p-0 m-0"
                aria-label="Quick brand selection"
              >
                {visibleBrands.map((brand) => {
                  const existingRule = findBrandAllowRule(
                    state.rules,
                    brand.id
                  );
                  const isAllowed = Boolean(
                    existingRule?.active && existingRule.effect === 'allow'
                  );
                  return (
                    <button
                      key={brand.id}
                      type="button"
                      disabled={busy}
                      aria-pressed={isAllowed}
                      onClick={() => onToggleBrandAllow(brand, existingRule)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium ${PRESSABLE_CLASS} ${
                        isAllowed
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                          : 'border-border bg-background text-foreground hover:bg-muted/60'
                      }`}
                    >
                      {isAllowed && (
                        <Check className="size-3.5" aria-hidden="true" />
                      )}
                      <span>{brand.label}</span>
                    </button>
                  );
                })}
              </fieldset>
            )}

            <div className="pt-1 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={onOpenRuleEditor}
                className={PRESSABLE_CLASS}
              >
                <Plus className="size-3.5 mr-1.5" aria-hidden="true" />
                Add category, product, or exception
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
