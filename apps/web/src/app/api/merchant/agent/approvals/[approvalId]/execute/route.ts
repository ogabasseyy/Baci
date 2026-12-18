import { executeApprovalRequestSchema } from '@baci/shared/contracts';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { executeMerchantAgentApproval } from '@/lib/merchant-agent/approval-engine';
import { resolveMerchantAgentAuthContext } from '@/lib/merchant-agent/auth-context';

const approvalIdSchema = z.string().uuid();

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ approvalId: string }> }
) {
  const resolved = await resolveMerchantAgentAuthContext(request);
  if (!resolved.ok) {
    return resolved.response;
  }

  const { approvalId } = await params;
  if (!approvalIdSchema.safeParse(approvalId).success) {
    return NextResponse.json(
      { error: 'Invalid approval ID', code: 'INVALID_APPROVAL_ID' },
      { status: 400 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body', code: 'INVALID_JSON' },
      { status: 400 }
    );
  }

  const parsed = executeApprovalRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid execution request', code: 'VALIDATION_FAILED' },
      { status: 400 }
    );
  }

  const result = await executeMerchantAgentApproval(resolved.context, {
    approvalId,
    idempotencyKey: parsed.data.idempotencyKey,
  });

  return NextResponse.json(result.body, { status: result.status });
}
