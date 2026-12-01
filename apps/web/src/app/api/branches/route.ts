import { type NextRequest, NextResponse } from 'next/server';
import {
  BRANCH_COLUMNS,
  BRANCH_LIST_COLUMNS,
  isDefaultBranchConflictError,
  mapBranchMutationError,
  parseRequestedMerchantId,
} from '@/app/api/branches/branch-route-utils';
import { authenticateApiRequest, hasPermission } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { requireMerchantFeatureAccess } from '@/lib/merchant-feature-gates';
import { sanitizePhone, sanitizeText } from '@/lib/sanitize-core';
import { branchCreateSchema, branchNameSchema } from '@/schemas/branches';

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const requestedMerchant = parseRequestedMerchantId(request);
    if (requestedMerchant.response) {
      return requestedMerchant.response;
    }

    const merchantContext = await getMerchantForApiRequest(
      auth.supabase,
      auth.user.id,
      { requestedMerchantId: requestedMerchant.merchantId }
    );
    if (!merchantContext) {
      return NextResponse.json(
        { error: 'Merchant not found' },
        { status: 404 }
      );
    }

    const { data: branches, error } = await auth.supabase
      .from('branches')
      .select(BRANCH_LIST_COLUMNS)
      .eq('merchant_id', merchantContext.merchantId)
      .eq('active', true)
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Branch list query failed:', error);
      return NextResponse.json(
        { error: 'Failed to list branches' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, branches: branches || [] });
  } catch (error) {
    console.error('Branch list error:', error);
    return NextResponse.json(
      { error: 'Failed to list branches' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { valid: csrfValid, response: csrfResponse } =
      await checkCsrfProtection(request);
    if (!csrfValid) {
      return (
        csrfResponse ??
        NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
      );
    }

    const requestedMerchant = parseRequestedMerchantId(request);
    if (requestedMerchant.response) {
      return requestedMerchant.response;
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Malformed JSON' }, { status: 400 });
    }

    const parsed = branchCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid input' },
        { status: 400 }
      );
    }

    const sanitizedName = branchNameSchema.safeParse(
      sanitizeText(parsed.data.name, 120)
    );
    if (!sanitizedName.success) {
      return NextResponse.json(
        {
          error:
            sanitizedName.error.issues[0]?.message || 'Invalid branch name',
        },
        { status: 400 }
      );
    }

    const merchantContext = await getMerchantForApiRequest(
      auth.supabase,
      auth.user.id,
      { requestedMerchantId: requestedMerchant.merchantId }
    );
    if (!merchantContext) {
      return NextResponse.json(
        { error: 'Merchant not found' },
        { status: 404 }
      );
    }

    const access = toUserAccess(merchantContext);
    if (!hasPermission(access, 'settings', 'edit')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { count: activeBranchCount, error: activeBranchCountError } =
      await auth.supabase
        .from('branches')
        .select('id', { count: 'exact', head: true })
        .eq('merchant_id', merchantContext.merchantId)
        .eq('active', true);

    if (activeBranchCountError) {
      console.error(
        'Branch active count query failed:',
        activeBranchCountError
      );
      return NextResponse.json(
        { error: 'Failed to create branch' },
        { status: 500 }
      );
    }

    const { address, city, state, phone, managerId, isDefault } = parsed.data;
    const isFirstActiveBranch = (activeBranchCount ?? 0) === 0;
    if (!isFirstActiveBranch) {
      const featureGateResponse = await requireMerchantFeatureAccess(
        auth.supabase,
        merchantContext.merchantId,
        'multi_branch'
      );
      if (featureGateResponse) {
        return featureGateResponse;
      }
    }

    const effectiveIsDefault = isFirstActiveBranch ? true : isDefault;
    const branchInsert = {
      merchant_id: merchantContext.merchantId,
      name: sanitizedName.data,
      address: address ? sanitizeText(address, 240) || null : null,
      city: city ? sanitizeText(city, 120) || null : null,
      state: state ? sanitizeText(state, 120) || null : null,
      phone: phone ? sanitizePhone(phone) || null : null,
      manager_id: managerId || null,
      is_default: effectiveIsDefault,
    };

    let { data: branch, error } = await auth.supabase
      .from('branches')
      .insert(branchInsert)
      .select(BRANCH_COLUMNS)
      .single();

    if (
      isFirstActiveBranch &&
      isDefaultBranchConflictError(error ?? undefined)
    ) {
      const featureGateResponse = await requireMerchantFeatureAccess(
        auth.supabase,
        merchantContext.merchantId,
        'multi_branch'
      );
      if (featureGateResponse) {
        return featureGateResponse;
      }

      const retryResult = await auth.supabase
        .from('branches')
        .insert({ ...branchInsert, is_default: false })
        .select(BRANCH_COLUMNS)
        .single();
      branch = retryResult.data;
      error = retryResult.error;
    }

    if (error) {
      return mapBranchMutationError(error, 'Failed to create branch');
    }

    return NextResponse.json({ success: true, branch }, { status: 201 });
  } catch (error) {
    console.error('Branch creation error:', error);
    return NextResponse.json(
      { error: 'Failed to create branch' },
      { status: 500 }
    );
  }
}
