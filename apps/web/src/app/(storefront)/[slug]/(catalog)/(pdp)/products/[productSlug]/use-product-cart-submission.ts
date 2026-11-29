import { useCart } from '@/hooks/cart';
import type { useMerchant } from '@/hooks/use-merchant-client';
import { useToast } from '@/hooks/use-toast';
import type { Product, ProductVariant } from '@/lib/products';
import { resolveVariantInventory } from '@/lib/resolve-variant-inventory';
import { resolveSerializedOfferStock } from '@/lib/serialized-offer-stock';
import type { ProductCondition } from './product-selection-condition';

export type ProductOfferSelection = NonNullable<Product['offers']>[number];

export interface ProductCartSubmissionInput {
  product: Product;
  merchant: ReturnType<typeof useMerchant>['merchant'];
  currentVariantSelection: { variant: ProductVariant } | null;
  selectedOffer: ProductOfferSelection | null;
  selectedCondition: ProductCondition;
  effectiveVariantAttributes: Record<string, string>;
  currentPrice: number;
  quantity: number;
}

/**
 * Builds the PDP add-to-cart handler from the current selection: carries
 * the exact option availability onto the cart line, requires a variant
 * choice for variant products, then confirms the add (the cart action tracks it).
 */
export function useProductCartSubmission({
  product,
  merchant,
  currentVariantSelection,
  selectedOffer,
  selectedCondition,
  effectiveVariantAttributes,
  currentPrice,
  quantity,
}: ProductCartSubmissionInput) {
  const {
    addToCart,
    awaitingTenantBinding = false,
    setMerchantSlug,
  } = useCart();
  const { toast } = useToast();

  // React Compiler owns memoization: return the closure directly.
  return () => {
    if (awaitingTenantBinding) {
      toast({
        title: 'Preparing your cart',
        description:
          'Your store cart is still loading. Please try again in a moment.',
      });
      return;
    }

    const variantForCart = currentVariantSelection?.variant;
    // The cart guard reads product stock: carry the exact option
    // availability (serialized units or offer quantity) so a stocked
    // selection on a zero-parent-stock product is not silently rejected.
    const inventory = variantForCart
      ? resolveVariantInventory(product, variantForCart)
      : undefined;
    const selectedOptionStock = inventory
      ? inventory.stock
      : selectedOffer
        ? (resolveSerializedOfferStock(selectedOffer, product) ??
          selectedOffer.stock_quantity ??
          product.stock)
        : product.stock;
    const productToAdd =
      variantForCart || selectedOffer
        ? {
            ...product,
            manage_stock: inventory
              ? inventory.manageStock
              : product.manage_stock,
            price: currentPrice,
            stock: selectedOptionStock,
          }
        : product;

    // Store merchant slug for checkout
    if (merchant?.slug) {
      setMerchantSlug(merchant.slug);
    }

    if (product.has_variants && !variantForCart) {
      toast({
        title: 'Select a variant',
        description: 'Please select a valid variant before adding this item.',
        variant: 'destructive',
      });
      return;
    }

    const outcome = addToCart(
      productToAdd,
      quantity,
      variantForCart
        ? {
            condition: selectedCondition,
            variantId: variantForCart.id,
            variantAttributes: effectiveVariantAttributes,
          }
        : selectedOffer
          ? { condition: selectedCondition, offerId: selectedOffer.id }
          : undefined
    );

    if (outcome === 'rejected') {
      toast({
        title: 'Unable to add to cart',
        description: 'There is no available stock left for this selection.',
        variant: 'destructive',
      });
      return;
    }

    // add_to_cart is reported once by the shared cart action
    // (hooks/cart/track-cart-add), not here, so the PDP never double-counts.

    const variantInfo = variantForCart
      ? ` (${Object.values(effectiveVariantAttributes).join(', ')})`
      : '';

    toast({
      title: 'Added to cart!',
      description: `${quantity} x ${product.name}${variantInfo} has been added to your cart.`,
    });
  };
}
