import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { hasPermission } from '@/lib/api-auth';
import {
  revalidateProductSlugs,
  revalidateProducts,
} from '@/lib/cache-revalidation';
import { checkCsrfProtection } from '@/lib/csrf';
import { expireProductBlogCache } from '@/lib/expire-product-blog-cache';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import {
  isPlanUpgradeDbError,
  merchantFeatureUpgradeResponse,
  requireProductCreationAccess,
} from '@/lib/merchant-feature-gates';
import { scheduleProductBlogPurgeAfterResponse } from '@/lib/schedule-product-blog-purge-after-response';
import { generateProductSlug } from '@/lib/seo-utils';
import { scheduleStorefrontProductPurge } from '@/lib/storefront-product-purge';
import {
  resolveProductPurgeCategorySegment,
  type StorefrontProductPurgeEntry,
} from '@/lib/storefront-product-purge-urls';
import { createClient } from '@/lib/supabase/server';

interface CSVRow {
  name: string;
  description?: string;
  price: string;
  stock_quantity?: string;
  category?: string;
  sku?: string;
  status?: string;
}

/**
 * Parse CSV text into rows
 */
function parseCSV(csvText: string): CSVRow[] {
  const lines = csvText.split('\n').filter((line) => line.trim());
  if (lines.length < 2) return [];

  const headers = lines[0]
    .split(',')
    .map((h) => h.trim().replace(/^"|"$/g, ''));
  const rows: CSVRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values: string[] = [];
    let currentValue = '';
    let insideQuotes = false;

    for (const char of lines[i]) {
      if (char === '"') {
        insideQuotes = !insideQuotes;
      } else if (char === ',' && !insideQuotes) {
        values.push(currentValue.trim());
        currentValue = '';
      } else {
        currentValue += char;
      }
    }
    values.push(currentValue.trim());

    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      row[header] = (values[index] || '').replace(/^"|"$/g, '');
    });

    rows.push(row as unknown as CSVRow);
  }

  return rows;
}

/**
 * POST /api/products/bulk-import
 * Bulk import products from CSV file
 */
export async function POST(request: NextRequest) {
  try {
    // CSRF protection
    const { valid: csrfValid, response: csrfResponse } =
      await checkCsrfProtection(request);
    if (!csrfValid) {
      return (
        csrfResponse ??
        NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
      );
    }

    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);

    // Auth check
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Get merchant (supports both owners and staff members)
    const merchantContext = await getMerchantForApiRequest(supabase, user.id);
    if (!merchantContext) {
      return NextResponse.json(
        { error: 'Merchant not found' },
        { status: 404 }
      );
    }
    const access = toUserAccess(merchantContext);
    if (!hasPermission(access, 'products', 'create')) {
      return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
    }
    const merchantId = merchantContext.merchantId;

    // Parse form data
    const formData = await request.formData();
    const file = formData.get('file') as File;

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    // Read CSV file
    const csvText = await file.text();
    const rows = parseCSV(csvText);

    if (rows.length === 0) {
      return NextResponse.json(
        { error: 'No valid rows found in CSV' },
        { status: 400 }
      );
    }

    const importableActiveRowCount = rows.filter((row) => {
      if (!row.name || !row.price) return false;
      const parsedPrice = Number.parseFloat(row.price);
      if (Number.isNaN(parsedPrice) || parsedPrice < 0) return false;
      return row.status !== 'archived';
    }).length;
    if (importableActiveRowCount > 0) {
      const limitResponse = await requireProductCreationAccess(
        supabase,
        merchantId,
        importableActiveRowCount
      );
      if (limitResponse) return limitResponse;
    }

    // Import products
    let successCount = 0;
    let failedCount = 0;
    const errors: string[] = [];
    const publicPurgeEntries: StorefrontProductPurgeEntry[] = [];
    const publicPurgeProductIds: string[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];

      try {
        // Validate required fields
        if (!row.name || !row.price) {
          errors.push(`Row ${i + 2}: Missing name or price`);
          failedCount++;
          continue;
        }

        const price = Number.parseFloat(row.price);
        if (Number.isNaN(price) || price < 0) {
          errors.push(`Row ${i + 2}: Invalid price value`);
          failedCount++;
          continue;
        }

        const stockQuantity = row.stock_quantity
          ? Number.parseInt(row.stock_quantity, 10)
          : null;
        if (
          stockQuantity !== null &&
          (Number.isNaN(stockQuantity) || stockQuantity < 0)
        ) {
          errors.push(`Row ${i + 2}: Invalid stock quantity`);
          failedCount++;
          continue;
        }

        // Create product - use generateProductSlug for consistency with other routes
        const productData = {
          merchant_id: merchantId,
          name: row.name,
          description: row.description || '',
          base_price: price,
          quantity: stockQuantity,
          track_quantity: stockQuantity !== null,
          category: row.category || null,
          sku: row.sku || null,
          status: row.status === 'draft' ? 'draft' : 'active',
          slug: generateProductSlug(row.name),
          images: [],
        };

        const { data: insertedProduct, error: insertError } = await supabase
          .from('products')
          .insert(productData)
          .select('id')
          .maybeSingle();

        if (insertError) {
          if (isPlanUpgradeDbError(insertError)) {
            if (successCount === 0) {
              return merchantFeatureUpgradeResponse('unlimited_products');
            }
            const remainingRows = rows.length - i;
            const remainingLabel =
              remainingRows > 1
                ? `Row ${i + 2} (${remainingRows} remaining rows skipped)`
                : `Row ${i + 2}`;
            errors.push(
              `${remainingLabel}: Your current plan is limited to 10 products. Upgrade to Baci Pro for unlimited products.`
            );
            failedCount += remainingRows;
            break;
          }
          errors.push(`Row ${i + 2}: ${insertError.message}`);
          failedCount++;
        } else {
          successCount++;
          // Draft imports are not publicly addressable, so they need the
          // existing merchant-wide tag refresh but must not trigger an edge
          // purge. Successful active rows must evict both their PDP and the
          // product listings that can now include them.
          const purgeSlug = productData.slug.trim() || insertedProduct?.id;
          if (productData.status === 'active' && purgeSlug) {
            if (insertedProduct?.id) {
              publicPurgeProductIds.push(insertedProduct.id);
            }
            publicPurgeEntries.push({
              slug: purgeSlug,
              categorySegment: resolveProductPurgeCategorySegment({
                slug: purgeSlug,
                name: productData.name,
                category: productData.category,
              }),
            });
          }
        }
      } catch (error) {
        errors.push(`Row ${i + 2}: ${(error as Error).message}`);
        failedCount++;
      }
    }

    // Invalidate draft-only imports cleanly; active imports run scoped immediate
    // expiry below without wiping unrelated merchant PDPs.
    if (successCount > 0 && publicPurgeEntries.length === 0) {
      revalidateProducts(merchantId);
    }

    if (publicPurgeEntries.length > 0) {
      // Per-slug Next cache entries survive the merchant-wide revalidation
      // above, so clear them before the Cloudflare purge can cause a refill.
      // An edge purge is always best-effort: its failure must never turn a
      // completed CSV import into an API error.
      try {
        const slugsExpired =
          revalidateProductSlugs(
            merchantId,
            publicPurgeEntries.map((entry) => entry.slug),
            { expireImmediately: true }
          ) === true;
        const originHardExpired =
          (slugsExpired &&
            revalidateProducts(merchantId, undefined, {
              expireImmediately: true,
              omitMerchantWidePdpDetails: true,
            }) === true) ||
          revalidateProducts(merchantId, undefined, {
            expireImmediately: true,
          }) === true;
        // Expire the merchant-scoped related-blog data before an edge MISS can
        // refill a stale article while the deferred lookup is still queued.
        expireProductBlogCache(merchantId);
        if (!originHardExpired) {
          console.warn(
            'Skipped Cloudflare product purge after bulk import because origin hard expiry failed',
            { merchantId }
          );
        } else {
          scheduleStorefrontProductPurge(
            merchantContext.merchantSlug,
            publicPurgeEntries
          );
          scheduleProductBlogPurgeAfterResponse({
            supabase,
            merchantId,
            merchantSlug: merchantContext.merchantSlug,
            productIds: publicPurgeProductIds,
            entries: publicPurgeEntries,
            categorySlugs: publicPurgeEntries.map(
              (entry) => entry.categorySegment
            ),
            // skipProductPurge alone: the core purge ran above, and omitting
            // skipWhenNoLinkedPosts keeps the scheduler's hostname fallback
            // when the deferred article lookup fails.
            skipProductPurge: true,
          });
        }
      } catch (purgeError) {
        console.warn('Skipped Cloudflare product purge after bulk import', {
          purgeError,
        });
      }
    }

    return NextResponse.json({
      success: successCount,
      failed: failedCount,
      errors,
    });
  } catch (error) {
    console.error('Bulk import error:', error);
    return NextResponse.json(
      { error: 'Internal server error', details: (error as Error).message },
      { status: 500 }
    );
  }
}
