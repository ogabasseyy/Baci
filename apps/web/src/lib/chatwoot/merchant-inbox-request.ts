import { getConfiguredAgenticMerchantSlug } from '@/lib/agentic/agentic-merchant-slug';
import { merchantShopping } from '@/lib/ekaette-shopping/merchant-shopping';
import { directConfigured, directInbox } from './direct-inbox';
import 'server-only';

import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest, hasPermission } from '@/lib/api-auth';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import {
  getMerchantInboxBinding,
  type MerchantInboxBinding,
} from './merchant-inbox-config';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };

export function merchantInboxError(
  status: number,
  error: string,
  code: string
): NextResponse {
  return NextResponse.json(
    { error, code },
    { status, headers: NO_STORE_HEADERS }
  );
}

export function merchantInboxJson(body: unknown): NextResponse {
  return NextResponse.json(body, { headers: NO_STORE_HEADERS });
}

/**
 * Authenticates the caller (cookie or Bearer), resolves their merchant (owner or staff) and
 * returns that merchant's inbox binding and the caller's session client. The
 * merchant is never chosen by the request: only the signed-in session selects it.
 */
type InboxResolution<B> = Promise<
  | {
      ok: true;
      binding: B;
      /** The caller's own RLS-scoped client: reads and writes stay under their rights. */
      supabase: NonNullable<
        Awaited<ReturnType<typeof authenticateApiRequest>>['supabase']
      >;
      merchantId: string;
      /** May this caller see order details (not just chats and customers)? */
      canViewOrders: boolean;
    }
  | { ok: false; response: NextResponse }
>;
export function resolveMerchantInboxRequest(
  request: NextRequest,
  action: 'view' | 'edit'
): InboxResolution<MerchantInboxBinding>;
export function resolveMerchantInboxRequest(
  request: NextRequest,
  action: 'view' | 'edit',
  direct: true
): InboxResolution<MerchantInboxBinding | null>;
export async function resolveMerchantInboxRequest(
  request: NextRequest,
  action: 'view' | 'edit',
  direct = false
): InboxResolution<MerchantInboxBinding | null> {
  // Web cookie sessions and mobile-admin Bearer sessions, both under RLS.
  const { user, supabase } = await authenticateApiRequest(request);
  if (!user || !supabase) {
    return {
      ok: false,
      response: merchantInboxError(401, 'Unauthorized', 'unauthorized'),
    };
  }

  const merchantContext = await getMerchantForApiRequest(supabase, user.id);
  if (!merchantContext) {
    return {
      ok: false,
      response: merchantInboxError(
        404,
        'Merchant not found',
        'merchant_not_found'
      ),
    };
  }
  if (!hasPermission(toUserAccess(merchantContext), 'customers', action)) {
    return {
      ok: false,
      response: merchantInboxError(403, 'Forbidden', 'forbidden'),
    };
  }

  const binding = getMerchantInboxBinding(merchantContext.merchantId);
  let enabled = direct && directConfigured();
  if (!binding && enabled) {
    const { merchantId, merchantSlug } = merchantContext;
    const configured =
      !!merchantSlug && merchantSlug === getConfiguredAgenticMerchantSlug();
    if (!configured && !merchantShopping({ merchantId, merchantSlug: '' })) {
      // Keep past conversations accessible if the store later leaves the pilot.
      const existing = await directInbox(merchantId, {
        op: 'list',
        page: 1,
        status: 'all',
      });
      if (!existing)
        return {
          ok: false,
          response: merchantInboxError(
            503,
            'Messages temporarily unavailable',
            'temporarily_unavailable'
          ),
        };
      enabled = !!existing.conversations?.length;
    }
  }
  if (!binding && !enabled) {
    return {
      ok: false,
      response: merchantInboxError(
        404,
        'Messages are not set up for this store',
        'inbox_unavailable'
      ),
    };
  }
  return {
    ok: true,
    binding,
    supabase,
    merchantId: merchantContext.merchantId,
    canViewOrders: hasPermission(
      toUserAccess(merchantContext),
      'orders',
      'view'
    ),
  };
}
