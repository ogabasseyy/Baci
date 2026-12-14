import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { logger } from '@/lib/logger';
import { InsuranceActivationError } from '@/services/insurance-activation-prep';
import { reconcileCustomerInsurancePolicy } from '@/services/insurance-activation-recovery';

const reconcilePolicySchema = z.object({
  policyId: z.string().uuid('Invalid policy ID'),
});

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { valid, response } = await checkCsrfProtection(request);
    if (!valid) {
      return response as NextResponse;
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON request body', code: 'INVALID_JSON' },
        { status: 400 }
      );
    }

    const parsed = reconcilePolicySchema.safeParse(body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return NextResponse.json(
        {
          error: firstIssue?.message || 'Invalid policy ID',
          code: 'VALIDATION_ERROR',
        },
        { status: 400 }
      );
    }

    const result = await reconcileCustomerInsurancePolicy({
      supabase: auth.supabase,
      policyId: parsed.data.policyId,
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof InsuranceActivationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status }
      );
    }
    logger.error({
      message: 'Failed to reconcile customer insurance activation status',
      error,
    });
    return NextResponse.json(
      { error: 'Internal server error', code: 'INTERNAL_ERROR' },
      { status: 500 }
    );
  }
}
