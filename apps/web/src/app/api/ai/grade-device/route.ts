import { type NextRequest, NextResponse } from 'next/server';
import { verifyCsrfToken } from '@/lib/csrf';
import { estimateTradeInValue } from './estimate-trade-in-value';
import { gradeDeviceMedia } from './grade-device-chain';
import { encodeDeviceMedia, readDeviceMedia } from './read-device-media';
import { resolveDeviceCheckStorefront } from './resolve-device-check-storefront';

export const maxDuration = 60;

function errorResponse(error: string, status: number, code?: string) {
  return NextResponse.json({ error, ...(code ? { code } : {}) }, { status });
}

/**
 * POST /api/ai/grade-device — anonymous storefront device check, called by
 * the web storefront (cookies + CSRF token) and the mobile app (neither).
 * The proxy enforces this path's per-IP budget (see rate-limit-routes.ts).
 */
export async function POST(request: NextRequest) {
  try {
    // Double-submit CSRF whenever the request carries cookies, mirroring
    // /api/search/assist: the native app posts no cookies and has no ambient
    // authority to abuse, while a cross-site page must not deputize a
    // shopper's browser into spending the AI budget. The token is verified
    // directly, so an Authorization header cannot waive it for a
    // cookie-carrying request. The web page sends it via fetchWithCsrf.
    if (request.headers.get('cookie') && !(await verifyCsrfToken(request))) {
      return errorResponse('CSRF validation failed', 403);
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return errorResponse('Invalid upload', 400, 'INVALID_UPLOAD');
    }

    const media = readDeviceMedia(formData);
    if (!media.ok) return errorResponse(media.error, media.status);

    // The price lookup must stay inside the store the request came from.
    const storefront = await resolveDeviceCheckStorefront(
      request,
      media.merchantSlug
    );
    if (!storefront.ok) {
      return errorResponse(
        storefront.error,
        storefront.status,
        'STOREFRONT_NOT_FOUND'
      );
    }

    const outcome = await gradeDeviceMedia(
      await encodeDeviceMedia(media.files),
      { signal: request.signal }
    );
    if (!outcome.ok) {
      if (outcome.kind === 'failed') {
        console.error(
          '[grade-device] analysis failed:',
          outcome.error instanceof Error
            ? outcome.error.message
            : 'unknown error'
        );
        return errorResponse(
          'We could not check this device right now. Please try again.',
          502,
          'ANALYSIS_FAILED'
        );
      }
      return errorResponse(
        'We could not recognise the device. Please record a clearer video.',
        502,
        'ANALYSIS_UNREADABLE'
      );
    }

    const estimate = await estimateTradeInValue(
      storefront.merchantId,
      outcome.data
    );

    return NextResponse.json({
      success: true,
      data: { ...outcome.data, ...estimate },
    });
  } catch (error) {
    console.error(
      '[grade-device] unexpected error:',
      error instanceof Error ? error.message : 'unknown error'
    );
    return errorResponse('Internal server error', 500);
  }
}
