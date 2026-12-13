import { type NextRequest, NextResponse } from 'next/server';
import { bindRetainedJumiaWebClient } from '@/lib/jumia/bind-retained-jumia-web-client';
import { getAttributeSet } from '@/lib/jumia/catalog';
import { JumiaApiError } from '@/lib/jumia/helpers';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';
import { authorizeJumiaMetadata } from '@/lib/jumia/metadata-request';
import { JumiaAttributeSetResponseSchema } from '@/schemas/jumia/catalog';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ attributeSetId: string }> }
) {
  try {
    const auth = await authorizeJumiaMetadata(request, true, context.params);
    if ('response' in auth) return auth.response;
    if (!auth.attributeSetId)
      return NextResponse.json(
        { error: 'Invalid attribute set ID' },
        { status: 400 }
      );
    bindRetainedJumiaWebClient(auth.client, 'attribute-set', request.signal);
    const attributes = JumiaAttributeSetResponseSchema.parse(
      await getAttributeSet(auth.client, auth.attributeSetId)
    );
    return NextResponse.json(attributes);
  } catch (error) {
    if (
      error instanceof JumiaRetainedTransportError &&
      error.phase === 'not-sent' &&
      error.status === 503
    )
      return NextResponse.json(
        {
          error:
            error.reason === 'credential'
              ? 'Reconnect Jumia to load metadata'
              : 'Jumia metadata temporarily unavailable',
        },
        { status: 503 }
      );
    return NextResponse.json(
      { error: 'Jumia attribute metadata unavailable' },
      {
        status:
          error instanceof JumiaApiError && error.status === 404 ? 404 : 502,
      }
    );
  }
}
