'use server';

import { getBlogPreviewSecret } from '@/env';
import { mintMerchantBlogPreviewToken } from '@/lib/blog-preview-token';
import { getMerchantForApiRequest } from '@/lib/get-merchant-for-api-request';
import { permissionGrantsAccess } from '@/lib/permission-grant';
import { createClient } from '@/lib/supabase/server';
import { merchantIdParamSchema } from '@/schemas/merchant-id-param';

/**
 * Generate a secure preview URL for a blog post.
 * 2026 Best Practice: Keep secrets on the server and use server actions for secure URL generation.
 * IMPORTANT: encodeURIComponent is required for secrets containing special characters like +, /, =
 */
type GetPreviewUrl = (
  merchantId: string,
  merchantSlug: string,
  postSlug: string
) => Promise<string>;

export const getPreviewUrl: GetPreviewUrl = async (
  merchantId: unknown,
  merchantSlug: string,
  postSlug: string
) => {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    throw new Error('Unauthorized');
  }

  const parsedMerchantId = merchantIdParamSchema.safeParse(
    typeof merchantId === 'string' ? merchantId.trim() : merchantId
  );
  if (!parsedMerchantId.success) {
    throw new Error('Merchant not found or access denied');
  }

  const merchant = await getMerchantForApiRequest(supabase, user.id, {
    requestedMerchantId: parsedMerchantId.data,
  });
  const canViewMarketing =
    merchant?.staffAccess.isOwner ||
    (merchant
      ? permissionGrantsAccess(
          merchant.staffAccess.permissions,
          'marketing',
          'view'
        )
      : false);

  if (
    !merchant ||
    merchant.merchantId !== parsedMerchantId.data ||
    merchant.merchantSlug !== merchantSlug ||
    !canViewMarketing
  ) {
    throw new Error('Merchant not found or access denied');
  }

  const secret = await Promise.resolve(getBlogPreviewSecret());
  const previewToken = mintMerchantBlogPreviewToken({
    secret,
    merchantId: merchant.merchantId,
    merchantSlug,
    postSlug,
  });
  const encodedToken = encodeURIComponent(previewToken);
  const encodedPostSlug = encodeURIComponent(postSlug);
  const encodedMerchantSlug = encodeURIComponent(merchantSlug);
  return `/api/blog/preview?secret=${encodedToken}&slug=${encodedPostSlug}&merchantSlug=${encodedMerchantSlug}`;
};
