import { isValidUuid } from '@/lib/sanitize-core';
import type { ReviewSortOption } from './apply-review-sort';

const VALID_SORT_OPTIONS = new Set<ReviewSortOption>([
  'newest',
  'oldest',
  'highest',
  'lowest',
  'helpful',
]);

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

export interface ParsedReviewsGetParams {
  isDashboardRequest: boolean;
  productId: string | null;
  merchantId: string | null;
  status: string | null;
  customerEmail: string | null;
  sort: ReviewSortOption;
  page: number;
  limit: number;
  offset: number;
}

export type ParseReviewsGetResult =
  | { ok: true; params: ParsedReviewsGetParams }
  | { ok: false; error: string; status: number };

export function parseReviewsGetParams(
  searchParams: URLSearchParams
): ParseReviewsGetResult {
  const rawProductId =
    searchParams.get('productId') ?? searchParams.get('product_id');
  const rawMerchantId =
    searchParams.get('merchantId') ?? searchParams.get('merchant_id');
  const rawCustomerEmail =
    searchParams.get('customerEmail') ?? searchParams.get('customer_email');
  const isDashboardRequest = Boolean(rawMerchantId);

  if (!isDashboardRequest) {
    if (!rawProductId || !isValidUuid(rawProductId)) {
      return {
        ok: false,
        error: 'Valid productId is required',
        status: 400,
      };
    }

    if (rawCustomerEmail !== null) {
      return {
        ok: false,
        error: 'Filtering by customerEmail is not allowed on public requests',
        status: 400,
      };
    }
  } else if (rawProductId && !isValidUuid(rawProductId)) {
    return {
      ok: false,
      error: 'Invalid productId',
      status: 400,
    };
  }

  const parsedLimit = Number.parseInt(searchParams.get('limit') || '', 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), MAX_LIMIT)
    : DEFAULT_LIMIT;

  const rawOffset = searchParams.get('offset');
  const parsedOffset =
    rawOffset !== null ? Number.parseInt(rawOffset, 10) : Number.NaN;

  let offset: number;
  let page: number;
  if (Number.isFinite(parsedOffset) && parsedOffset >= 0) {
    offset = parsedOffset;
    page = Math.floor(offset / limit) + 1;
  } else {
    const parsedPage = Number.parseInt(searchParams.get('page') || '1', 10);
    page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    offset = (page - 1) * limit;
  }

  const rawSort = searchParams.get('sort') as ReviewSortOption | null;
  const sort: ReviewSortOption =
    rawSort && VALID_SORT_OPTIONS.has(rawSort) ? rawSort : 'newest';

  return {
    ok: true,
    params: {
      isDashboardRequest,
      productId: rawProductId || null,
      merchantId: rawMerchantId || null,
      status: searchParams.get('status'),
      customerEmail: rawCustomerEmail?.trim().toLowerCase() || null,
      sort,
      page,
      limit,
      offset,
    },
  };
}
