import type { SupabaseClient } from '@supabase/supabase-js';
import { getTrackedCustomerCancellationProducts } from '@/lib/get-tracked-customer-cancellation-products';
import { logger } from '@/lib/logger';
import { productCacheRevalidation } from '@/lib/product-cache-revalidation';
import { scheduleOrderProductBlogPurgeAfterResponse } from '@/lib/schedule-order-product-blog-purge-after-response';

export interface CancellationCacheSnapshot {
  merchant_id: string;
  order_items: unknown[];
}

export async function revalidateCancelledOrderCaches({
  supabase,
  orderId,
  preCancelSnapshot,
}: {
  supabase: SupabaseClient;
  orderId: string;
  preCancelSnapshot: CancellationCacheSnapshot | null;
}) {
  try {
    let cancelledOrder: {
      merchant_id?: string | null;
      order_items?: unknown;
    } | null = null;
    let cancelledOrderError: unknown = null;
    try {
      const reread = await supabase
        .from('orders')
        .select('merchant_id, order_items(product_id, variant_id)')
        .eq('id', orderId)
        .maybeSingle();
      cancelledOrder = reread.data;
      cancelledOrderError = reread.error;
    } catch (rereadError) {
      cancelledOrderError = rereadError;
    }

    const effectiveOrder = cancelledOrder ?? preCancelSnapshot;
    if (!effectiveOrder) {
      throw cancelledOrderError ?? new Error('Cancelled order not found');
    }
    if (!cancelledOrder) {
      logger.warn({
        message:
          'Cancelled order reread failed; purging from pre-cancellation snapshot',
        orderId,
        error: cancelledOrderError,
      });
    }

    const typedOrder = effectiveOrder as unknown as {
      merchant_id?: string | null;
      order_items?: unknown;
    };
    const orderItems = (
      Array.isArray(typedOrder.order_items) ? typedOrder.order_items : []
    ).filter(
      (item): item is { product_id?: unknown; variant_id?: unknown } =>
        typeof item === 'object' && item !== null
    );
    const productIds = Array.from(
      new Set(
        orderItems
          .map((item) => item.product_id)
          .filter(
            (productId): productId is string =>
              typeof productId === 'string' && productId.trim().length > 0
          )
          .map((productId) => productId.trim())
      )
    );
    const merchantId = typedOrder.merchant_id?.trim();
    if (merchantId && productIds.length > 0) {
      const trackedProducts = await getTrackedCustomerCancellationProducts({
        merchantId,
        productIds,
        supabase,
      });
      const trackedProductIds = trackedProducts.map((product) => product.id);
      const slugs = trackedProducts
        .map((product) => product.slug)
        .filter((slug): slug is string => Boolean(slug?.trim()))
        .map((slug) => slug.trim());
      if (slugs.length > 0) {
        productCacheRevalidation.revalidateProductSlugs(merchantId, slugs);
      }

      if (trackedProductIds.length > 0) {
        try {
          productCacheRevalidation.revalidateProducts(merchantId, undefined, {
            feedScope: 'merchant',
          });
        } catch (productCacheError) {
          logger.error({
            message:
              'Failed to revalidate product caches after customer cancellation',
            orderId,
            merchantId,
            error: productCacheError,
          });
        }
        scheduleOrderProductBlogPurgeAfterResponse({
          merchantId,
          productIds: trackedProductIds,
          supabase,
        });
      }
    }
  } catch (cacheError) {
    logger.error({
      message: 'Failed to queue product caches after customer cancellation',
      orderId,
      error: cacheError,
    });
  }
}
