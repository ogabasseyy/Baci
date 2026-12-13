import { type NextRequest, NextResponse } from 'next/server';
import { bindRetainedJumiaWebClient } from '@/lib/jumia/bind-retained-jumia-web-client';
import { getAllBrands } from '@/lib/jumia/catalog';
import { JumiaApiError } from '@/lib/jumia/helpers';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';
import { authorizeJumiaMetadata } from '@/lib/jumia/metadata-request';
import { logger } from '@/lib/logger';
import { JumiaBrandsResponseSchema } from '@/schemas/jumia/catalog';

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeJumiaMetadata(request, false);
    if ('response' in auth) return auth.response;
    bindRetainedJumiaWebClient(auth.client, 'brands', request.signal);
    const brands = JumiaBrandsResponseSchema.shape.brands.element
      .array()
      .parse(await getAllBrands(auth.client));
    return NextResponse.json({
      brands,
      availability: { scope: 'provider-wide', destinationVerified: false },
    });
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
    if (
      error instanceof Error &&
      (error.message.includes('prerendering') ||
        error.message.includes('dynamic server usage'))
    )
      throw error;
    if (error instanceof JumiaApiError && error.status === 404) {
      if (!new URL(request.url).searchParams.has('integrationId'))
        return NextResponse.json({ brands: [] });
      return NextResponse.json(
        { error: 'Jumia integration unavailable' },
        { status: 404 }
      );
    }
    logger.error({
      message: 'Jumia brands metadata unavailable',
      status: 502,
      kind: error instanceof JumiaApiError ? 'provider' : 'metadata',
    });
    return NextResponse.json(
      { error: 'Failed to fetch brands' },
      { status: 502 }
    );
  }
}
