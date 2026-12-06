import { withDeadline } from '@baci/shared';
import { DocumentPolicyLinksSchema } from '@baci/shared/receipt';
import { useQuery } from '@tanstack/react-query';
import { EXPO_PUBLIC_API_URL } from '@/env';
import { withSupabaseRetry } from '@/lib/api';
import { CONFIG } from '@/lib/config';
import { fetchWithTimeout } from '@/lib/fetch-with-timeout';
import { createLogger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import { MerchantReceiptInfoSchema } from '@/schemas/receipt';
import type { MerchantReceiptInfo } from '@/types/receipt';

const log = createLogger('Receipts');
const MERCHANT_SLUG = CONFIG.MERCHANT_SLUG || 'ogabassey';

function normalizeLegacyBrandColors(data: unknown): unknown {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return data;
  }
  const brandColors = (data as Record<string, unknown>).brand_colors;
  if (
    brandColors === null ||
    typeof brandColors !== 'object' ||
    Array.isArray(brandColors)
  ) {
    return data;
  }
  const colors = brandColors as Record<string, unknown>;
  if (colors.accent !== undefined || colors.primary === undefined) {
    return data;
  }
  return {
    ...(data as Record<string, unknown>),
    brand_colors: { ...colors, accent: colors.primary },
  };
}

async function fetchReceiptPolicyLinks(signal: AbortSignal) {
  try {
    const origin = EXPO_PUBLIC_API_URL?.replace(/\/+$/, '');
    if (!origin) return undefined;

    const slug = encodeURIComponent(MERCHANT_SLUG);
    const deadlineMs = Date.now() + 1500;
    const response = await fetchWithTimeout(
      `${origin}/api/storefront/${slug}/receipt-policy-links`,
      { signal, deadlineMs }
    );
    if (!response.ok) return undefined;
    const data = await withDeadline(response.json(), deadlineMs);
    const parsed = DocumentPolicyLinksSchema.safeParse(data);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function useMerchantReceiptInfo() {
  return useQuery<MerchantReceiptInfo>({
    queryKey: ['merchant_receipt_info', MERCHANT_SLUG],
    queryFn: async ({ signal }) => {
      log.info('Fetching merchant receipt info for:', MERCHANT_SLUG);

      const [{ data, error }, policyLinks] = await Promise.all([
        withSupabaseRetry(
          async () =>
            await supabase
              .rpc('get_storefront_receipt_merchant_info', {
                p_slug: MERCHANT_SLUG,
              })
              .maybeSingle(),
          { maxRetries: 3 }
        ),
        fetchReceiptPolicyLinks(signal),
      ]);

      if (error) throw error;
      if (!data) throw new Error('Merchant not found');

      // Legacy merchant rows may store brand_colors with only `primary`
      // (the JSONB column is unconstrained). The renderer falls back to
      // the primary color when `accent` is absent, so normalize the
      // legacy shape before validating instead of failing the query.
      const result = MerchantReceiptInfoSchema.safeParse(
        normalizeLegacyBrandColors(data)
      );
      if (!result.success) {
        log.warn(
          'Merchant receipt info validation warning:',
          result.error.message
        );
        throw result.error;
      }

      return {
        ...result.data,
        receipt_policy_links: policyLinks?.receiptPolicyLinks,
        proforma_policy_links: policyLinks?.proformaPolicyLinks,
      };
    },
    // Refresh receipt policy opt-ins when customers reopen a document.
    staleTime: 60_000,
    networkMode: 'always',
    retry: false,
  });
}
