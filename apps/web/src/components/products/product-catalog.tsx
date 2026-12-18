'use client';

import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useProductContext } from '@/contexts/product-context';
import { useDebounce } from '@/hooks/use-debounce';
import { useMerchant } from '@/hooks/use-merchant-client';
import { useToast } from '@/hooks/use-toast';
import { formatCurrencyWithConfig, getCurrencyConfig } from '@/lib/currency';
import type { Product } from '@/lib/products';
import { CatalogJumiaWizard } from './jumia/catalog-jumia-wizard';
import { mergeLocalProducts } from './merge-local-products';
import { ProductCatalogTable } from './product-catalog-table';
import { parsePriceInput } from './product-currency-input';
import { saveDirtyProducts } from './save-dirty-products';
import { useJumiaIntegrations } from './use-jumia-integrations';

type CatalogToast = ReturnType<typeof useToast>['toast'];

interface RunProductSaveParams {
  dirtyProductIdsForSave: Set<string>;
  isMountedRef: RefObject<boolean>;
  hasQueuedSaveRef: RefObject<boolean>;
  isSavingRef: RefObject<boolean>;
  dirtyProductSnapshotsRef: RefObject<Map<string, Product>>;
  dirtyProductRevisionsRef: RefObject<Map<string, number>>;
  localProductsRef: RefObject<Product[]>;
  updateProduct: (product: Product) => Promise<unknown>;
  toast: CatalogToast;
  setIsSaving: Dispatch<SetStateAction<boolean>>;
  setDirtyProducts: Dispatch<SetStateAction<Set<string>>>;
  setSaveFlushCounter: Dispatch<SetStateAction<number>>;
}

/**
 * Module-scope save runner. The try/finally control flow lives here rather than
 * inside the component effect because React Compiler cannot lower a
 * TryStatement with a finalizer, which would bail out the whole component.
 */
async function runProductSave({
  dirtyProductIdsForSave,
  isMountedRef,
  hasQueuedSaveRef,
  isSavingRef,
  dirtyProductSnapshotsRef,
  dirtyProductRevisionsRef,
  localProductsRef,
  updateProduct,
  toast,
  setIsSaving,
  setDirtyProducts,
  setSaveFlushCounter,
}: RunProductSaveParams): Promise<void> {
  const dirtyProductSnapshotsForSave = new Map(
    dirtyProductSnapshotsRef.current
  );
  const dirtyProductRevisionsForSave = new Map(
    dirtyProductRevisionsRef.current
  );

  if (isMountedRef.current) {
    setIsSaving(true);
  }
  try {
    const { failedIds, fulfilledIds, skippedIds } = await saveDirtyProducts({
      dirtyProductIds: dirtyProductIdsForSave,
      dirtyProductSnapshots: dirtyProductSnapshotsForSave,
      localProducts: localProductsRef.current,
      updateProduct,
    });

    if (failedIds.length > 0) {
      console.error('Failed to save products', failedIds);
    }

    if (!isMountedRef.current) {
      return;
    }

    const hasQueuedFollowUp = hasQueuedSaveRef.current;
    const fulfilledCurrentIds = fulfilledIds.filter((id) => {
      return (
        dirtyProductRevisionsRef.current.get(id) ===
        dirtyProductRevisionsForSave.get(id)
      );
    });
    const staleFulfilledCount =
      fulfilledIds.length - fulfilledCurrentIds.length;

    if (staleFulfilledCount > 0) {
      hasQueuedSaveRef.current = true;
    }

    if (fulfilledCurrentIds.length > 0) {
      for (const id of fulfilledCurrentIds) {
        dirtyProductSnapshotsRef.current.delete(id);
        dirtyProductRevisionsRef.current.delete(id);
      }
      setDirtyProducts((current) => {
        const next = new Set(current);
        for (const id of fulfilledCurrentIds) {
          next.delete(id);
        }
        return next;
      });
    }

    if (
      failedIds.length === 0 &&
      skippedIds.length === 0 &&
      staleFulfilledCount === 0
    ) {
      toast({
        title: 'Changes Saved',
        description: `Updated ${fulfilledIds.length} product(s).`,
      });
      return;
    }

    if (fulfilledCurrentIds.length > 0) {
      toast({
        title: 'Partial Save',
        description: `Saved ${fulfilledCurrentIds.length} product(s). ${failedIds.length + skippedIds.length + staleFulfilledCount} change(s) are still pending.`,
        variant: 'destructive',
      });
      return;
    }

    if (
      staleFulfilledCount > 0 &&
      failedIds.length === 0 &&
      skippedIds.length === 0
    ) {
      return;
    }

    if (hasQueuedFollowUp) {
      return;
    }

    toast({
      title: 'Save Failed',
      description: 'Could not save changes. Please try again.',
      variant: 'destructive',
    });
  } finally {
    const shouldFlushQueuedSave = hasQueuedSaveRef.current;
    hasQueuedSaveRef.current = false;
    isSavingRef.current = false;
    if (isMountedRef.current) {
      setIsSaving(false);
      if (shouldFlushQueuedSave) {
        setSaveFlushCounter((current) => current + 1);
      }
    }
  }
}

interface ProductCatalogProps {
  statusFilter: string;
  stockFilter: string;
  onEditProduct?: (product: Product) => void;
}

export function ProductCatalog({
  statusFilter: _statusFilter,
  stockFilter: _stockFilter,
  onEditProduct,
}: ProductCatalogProps) {
  const { products, isLoading, pagination, setPage, updateProduct } =
    useProductContext();
  const { merchant, loading: merchantLoading } = useMerchant();
  const jumiaMerchantId = merchantLoading ? undefined : merchant?.id;
  const { toast } = useToast();
  const [localProducts, setLocalProducts] = useState(products);
  const [dirtyProducts, setDirtyProducts] = useState<Set<string>>(new Set());
  // Merge incoming context products with unsaved local edits during render
  // (prev-input comparison) instead of a setState-in-effect, which keeps React
  // Compiler memoization enabled. `localProducts` must persist in-flight edits
  // across context refreshes, so it cannot be a pure derivation.
  const [prevMergeProducts, setPrevMergeProducts] = useState(products);
  const [prevMergeDirty, setPrevMergeDirty] = useState(dirtyProducts);
  if (products !== prevMergeProducts || dirtyProducts !== prevMergeDirty) {
    setPrevMergeProducts(products);
    setPrevMergeDirty(dirtyProducts);
    setLocalProducts((current) =>
      mergeLocalProducts({
        current,
        dirtyProductIds: dirtyProducts,
        incoming: products,
      })
    );
  }
  const debouncedDirtyProducts = useDebounce(dirtyProducts, 1000);
  const [isSaving, setIsSaving] = useState(false);
  const [saveFlushCounter, setSaveFlushCounter] = useState(0);
  const [expandedProducts, setExpandedProducts] = useState<Set<string>>(
    new Set()
  );
  const [wizardMerchant, setWizardMerchant] = useState<string | undefined>();
  if (wizardMerchant && wizardMerchant !== jumiaMerchantId) {
    setWizardMerchant(undefined);
  }
  const localProductsRef = useRef(localProducts);
  const dirtyProductsRef = useRef(dirtyProducts);
  const dirtyProductSnapshotsRef = useRef<Map<string, Product>>(new Map());
  const dirtyProductRevisionsRef = useRef<Map<string, number>>(new Map());
  const nextDirtyProductRevisionRef = useRef(0);
  const isMountedRef = useRef(false);
  const isSavingRef = useRef(false);
  const hasQueuedSaveRef = useRef(false);
  const {
    jumiaIntegrations,
    jumiaIntegrationId,
    setJumiaIntegrationId,
    jumiaLoading,
  } = useJumiaIntegrations(jumiaMerchantId, toast);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    localProductsRef.current = localProducts;
  }, [localProducts]);

  useEffect(() => {
    dirtyProductsRef.current = dirtyProducts;
  }, [dirtyProducts]);

  useEffect(() => {
    const nextSnapshots = new Map(dirtyProductSnapshotsRef.current);
    const productsById = new Map(
      localProducts.map((product) => [product.id, product])
    );

    for (const productId of dirtyProducts) {
      const product = productsById.get(productId);
      if (product) {
        nextSnapshots.set(productId, product);
      }
    }

    for (const productId of Array.from(nextSnapshots.keys())) {
      if (!dirtyProducts.has(productId)) {
        nextSnapshots.delete(productId);
        dirtyProductRevisionsRef.current.delete(productId);
      }
    }

    dirtyProductSnapshotsRef.current = nextSnapshots;
  }, [dirtyProducts, localProducts]);

  // Re-run only when the debounced dirty set changes (i.e., the user makes
  // new edits) or when an edit was queued during an in-flight save. We do NOT
  // list `isSaving` as a dep — that would create an infinite retry loop on
  // persistent save failures: a failed save leaves products in the dirty set,
  // `isSaving` flips false at end of the request, the effect re-fires, save
  // fails again, repeat. Instead, guard against overlapping saves via
  // `isSavingRef` and flush at most one queued follow-up save after the
  // current request settles.
  //
  // The save is inlined inside the effect rather than extracted via the
  // experimental `useEffectEvent` (dropped from stable React 19) or a manual
  // `useRef` callback. React Compiler stabilizes `updateProduct` / `toast`
  // identities so we can list them as deps without spurious re-runs.
  useEffect(() => {
    const isQueuedFlush = saveFlushCounter > 0;
    const dirtyProductIdsForSave = new Set(
      Array.from(debouncedDirtyProducts).filter((id) =>
        dirtyProductsRef.current.has(id)
      )
    );

    if (dirtyProductIdsForSave.size === 0) {
      if (isQueuedFlush) {
        hasQueuedSaveRef.current = false;
      }
      return;
    }

    if (isSavingRef.current) {
      hasQueuedSaveRef.current = true;
      return;
    }

    isSavingRef.current = true;
    void runProductSave({
      dirtyProductIdsForSave,
      isMountedRef,
      hasQueuedSaveRef,
      isSavingRef,
      dirtyProductSnapshotsRef,
      dirtyProductRevisionsRef,
      localProductsRef,
      updateProduct,
      toast,
      setIsSaving,
      setDirtyProducts,
      setSaveFlushCounter,
    });
  }, [debouncedDirtyProducts, saveFlushCounter, updateProduct, toast]);

  const markProductDirty = (productId: string) => {
    nextDirtyProductRevisionRef.current += 1;
    dirtyProductRevisionsRef.current.set(
      productId,
      nextDirtyProductRevisionRef.current
    );
    setDirtyProducts((current) => new Set(current).add(productId));
  };

  const toggleProduct = (productId: string) => {
    setExpandedProducts((current) => {
      const next = new Set(current);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
  };

  const handlePriceChange = (productId: string, newPrice: string) => {
    const priceValue = parsePriceInput(newPrice, locale);
    if (Number.isNaN(priceValue) || priceValue < 0) return;

    setLocalProducts((current) =>
      current.map((product) =>
        product.id === productId ? { ...product, price: priceValue } : product
      )
    );
    markProductDirty(productId);
  };

  const handleStockChange = (
    productId: string,
    newStock: number,
    variantId?: string
  ) => {
    if (newStock < 0) return;

    setLocalProducts((current) =>
      current.map((product) => {
        if (product.id !== productId) return product;

        if (variantId && product.variants) {
          return {
            ...product,
            variants: product.variants.map((variant) =>
              variant.id === variantId
                ? { ...variant, stock_quantity: newStock }
                : variant
            ),
          };
        }

        return { ...product, stock: newStock };
      })
    );
    markProductDirty(productId);
  };

  const currencyConfig = getCurrencyConfig(
    merchant?.country,
    merchant?.payout_currency
  );
  const formatCurrency = (amount: number) => {
    return formatCurrencyWithConfig(amount, currencyConfig);
  };
  const currencySymbol = currencyConfig.symbol;
  const locale = currencyConfig.locale;

  return (
    <Card className="flex-1 flex flex-col border border-border/40 shadow-sm bg-white/50 dark:bg-card/30 backdrop-blur-xs">
      <CardHeader className="px-6 py-4 border-b border-primary/10">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-xl font-semibold tracking-tight">
              Product Catalog
            </CardTitle>
            <CardDescription className="mt-1 text-sm text-muted-foreground/80">
              Manage your inventory, pricing, and stock levels.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex-1 overflow-hidden p-0">
        <ProductCatalogTable
          products={localProducts}
          expandedProducts={expandedProducts}
          dirtyProducts={dirtyProducts}
          isLoading={isLoading}
          isSaving={isSaving}
          jumiaLoading={jumiaLoading}
          jumiaIntegrationId={jumiaIntegrationId}
          jumiaIntegrations={jumiaIntegrations}
          onToggleProduct={toggleProduct}
          onPriceChange={handlePriceChange}
          onStockChange={handleStockChange}
          onEditProduct={onEditProduct}
          onExportProduct={() => setWizardMerchant(jumiaMerchantId)}
          onSelectJumiaIntegration={(integrationId) => {
            setJumiaIntegrationId(integrationId);
            setWizardMerchant(jumiaMerchantId);
          }}
          currencySymbol={currencySymbol}
          locale={locale}
          formatCurrency={formatCurrency}
        />
      </CardContent>
      {pagination.totalPages > 1 && (
        <div className="flex items-center justify-between px-6 py-3 border-t border-border/40 bg-muted/5">
          <div className="text-xs text-muted-foreground font-medium">
            Showing{' '}
            <span className="text-foreground">
              {(pagination.page - 1) * pagination.limit + 1}
            </span>{' '}
            to{' '}
            <span className="text-foreground">
              {Math.min(pagination.page * pagination.limit, pagination.total)}
            </span>{' '}
            of <span className="text-foreground">{pagination.total}</span>{' '}
            products
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(pagination.page - 1)}
              disabled={pagination.page === 1 || isLoading}
              className="h-8 text-xs"
            >
              Previous
            </Button>
            <div className="text-xs font-medium px-2">
              Page {pagination.page} of {pagination.totalPages}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(pagination.page + 1)}
              disabled={pagination.page === pagination.totalPages || isLoading}
              className="h-8 text-xs"
            >
              Next
            </Button>
          </div>
        </div>
      )}
      <CatalogJumiaWizard
        open={!!wizardMerchant && wizardMerchant === jumiaMerchantId}
        onClose={() => setWizardMerchant(undefined)}
        merchantId={jumiaMerchantId}
        integrationId={jumiaIntegrationId}
        integrations={jumiaIntegrations}
      />
    </Card>
  );
}
