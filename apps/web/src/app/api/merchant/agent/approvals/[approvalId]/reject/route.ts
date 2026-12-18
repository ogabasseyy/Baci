import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { rejectMerchantAgentApproval } from '@/lib/merchant-agent/approval-engine';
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

  const result = await rejectMerchantAgentApproval(
    resolved.context,
    approvalId
  );

  return NextResponse.json(result.body, { status: result.status });
}
