import {
  type PayOnDeliverySelectorItem,
  payOnDeliveryManagement,
} from '@baci/shared/contracts';
import { type NextRequest, NextResponse } from 'next/server';
import { resolveFeatureSettingsAccess } from '@/app/api/merchant/features/resolve-feature-settings-access';
import { authenticateApiRequest } from '@/lib/api-auth';
import { logger } from '@/lib/logger';

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

function escapeIlikePattern(input: string): string {
  return input.replace(/[%_\\]/g, (match) => `\\${match}`);
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return jsonNoStore({ error: auth.error || 'Unauthorized' }, 401);
    }

    const params = request.nextUrl.searchParams;
    const parsed = payOnDeliveryManagement.selectorQuerySchema.safeParse({
      merchantId: params.get('merchantId') ?? undefined,
      targetType: params.get('targetType'),
      search: params.get('search') ?? '',
      limit: params.get('limit') ?? 25,
    });

    if (!parsed.success) {
      return jsonNoStore(
        {
          error: parsed.error.issues[0]?.message ?? 'Invalid selector query.',
        },
        400
      );
    }

    const { access, error: accessError } = await resolveFeatureSettingsAccess({
      permission: 'read',
      requestedMerchantId: parsed.data.merchantId ?? null,
      supabase: auth.supabase,
      userId: auth.user.id,
    });
    if (accessError || !access) {
      return jsonNoStore(
        { error: accessError?.message ?? 'Forbidden' },
        accessError?.status ?? 403
      );
    }

    const searchPattern = parsed.data.search
      ? `%${escapeIlikePattern(parsed.data.search)}%`
      : null;
    const { targetType, limit } = parsed.data;
    let items: PayOnDeliverySelectorItem[] = [];

    if (targetType === 'product') {
      let query = auth.supabase
        .from('products')
        .select('id, name, sku, status')
        .eq('merchant_id', access.merchantId)
        .eq('status', 'active')
        .order('name', { ascending: true })
        .limit(limit);
      if (searchPattern) {
        query = query.ilike('name', searchPattern);
      }
      const { data, error } = await query;
      if (error) throw error;
      items = (data ?? []).map((row) => ({
        id: row.id.toLowerCase(),
        label: row.name,
        subtitle: row.sku ? `SKU: ${row.sku}` : null,
        isActive: row.status === 'active',
      }));
    } else if (targetType === 'brand') {
      let query = auth.supabase
        .from('brands')
        .select('id, name, is_active')
        .eq('merchant_id', access.merchantId)
        .neq('is_active', false)
        .order('name', { ascending: true })
        .limit(limit);
      if (searchPattern) {
        query = query.ilike('name', searchPattern);
      }
      const { data, error } = await query;
      if (error) throw error;
      items = (data ?? []).map((row) => ({
        id: row.id.toLowerCase(),
        label: row.name,
        subtitle: 'Entire brand',
        isActive: row.is_active !== false,
      }));
    } else {
      const { data: allCategories, error } = await auth.supabase
        .from('categories')
        .select('id, name, parent_id, is_active')
        .eq('merchant_id', access.merchantId)
        .neq('is_active', false)
        .order('name', { ascending: true });
      if (error) throw error;

      const byId = new Map(
        (allCategories ?? []).map((cat) => [cat.id, cat.name])
      );
      const searchLower = parsed.data.search.toLowerCase();
      items = (allCategories ?? [])
        .filter((cat) =>
          searchLower ? cat.name.toLowerCase().includes(searchLower) : true
        )
        .slice(0, limit)
        .map((cat) => {
          const parentName = cat.parent_id ? byId.get(cat.parent_id) : null;
          return {
            id: cat.id.toLowerCase(),
            label: cat.name,
            subtitle: parentName
              ? `${parentName} → ${cat.name} (includes subcategories)`
              : 'Top-level category (includes subcategories)',
            isActive: cat.is_active !== false,
          };
        });
    }

    return jsonNoStore({ items });
  } catch (error) {
    logger.error({
      message: 'GET /api/merchant/pay-on-delivery/selectors failed',
      error: error instanceof Error ? error : new Error('Unknown error'),
    });
    return jsonNoStore({ error: 'Unable to load selector options.' }, 500);
  }
}
