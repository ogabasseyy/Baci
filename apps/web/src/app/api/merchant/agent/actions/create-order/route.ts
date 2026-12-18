import { createManualOrderRequestSchema } from '@baci/shared/contracts';
import { type NextRequest, NextResponse } from 'next/server';
import { resolveMerchantAgentAuthContext } from '@/lib/merchant-agent/auth-context';
import { createMerchantAgentManualOrder } from '@/lib/merchant-agent/order-helpers';

export async function POST(request: NextRequest) {
  const resolved = await resolveMerchantAgentAuthContext(request);
  if (!resolved.ok) {
    return resolved.response;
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

  const parsed = createManualOrderRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid manual order draft', code: 'VALIDATION_FAILED' },
      { status: 400 }
    );
  }

  const result = await createMerchantAgentManualOrder(
    resolved.context,
    parsed.data
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, code: result.code },
      { status: result.status }
    );
  }

  return NextResponse.json(result.data, {
    status: result.data.outcome === 'created' ? 201 : 200,
  });
}
