import { createAgentProductRequestSchema } from '@baci/shared/contracts';
import { type NextRequest, NextResponse } from 'next/server';
import { resolveMerchantAgentAuthContext } from '@/lib/merchant-agent/auth-context';
import { createMerchantAgentProduct } from '@/lib/merchant-agent/product-helpers';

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

  const parsed = createAgentProductRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid product draft', code: 'VALIDATION_FAILED' },
      { status: 400 }
    );
  }

  const result = await createMerchantAgentProduct(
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
