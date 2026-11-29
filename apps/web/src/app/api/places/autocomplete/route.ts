import { type NextRequest, NextResponse } from 'next/server';
import { placesAutocompleteSchema } from '@/schemas/places-autocomplete';
import {
  fetchGeoapifyPredictions,
  GeoapifyAutocompleteError,
} from '../geoapify-autocomplete';
import { fetchGoogleAutocomplete } from '../google-autocomplete';
import {
  buildAutocompleteCacheKey,
  getCachedAutocomplete,
  setCachedAutocomplete,
} from './cache';

const PUBLIC_GEOAPIFY_CACHE_CONTROL =
  'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';
const PRIVATE_GEOAPIFY_CACHE_CONTROL = 'private, max-age=60';

function geoapifyCacheControl(sessionToken?: string): string {
  return sessionToken
    ? PRIVATE_GEOAPIFY_CACHE_CONTROL
    : PUBLIC_GEOAPIFY_CACHE_CONTROL;
}

/** Google first within the shared budget; Geoapify needs no Details lookup. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const parsed = placesAutocompleteSchema.safeParse({
    fallback: params.get('fallback') || undefined,
    input: params.get('input') || '',
    sessionToken: params.get('sessionToken') || undefined,
    country: params.get('country') || undefined,
  });
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid address search' },
      { status: 400 }
    );
  const { input, sessionToken, country, fallback } = parsed.data;
  if (input.length < 2)
    return NextResponse.json(
      { predictions: [] },
      { headers: { 'Cache-Control': 'no-store' } }
    );

  // Google Maps Platform terms prohibit caching Google Places prediction lists;
  // always keep Google responses uncached (`no-store`).
  const google = await fetchGoogleAutocomplete(input, sessionToken, country);
  if (
    google.status === 400 ||
    (google.status === 500 &&
      google.body.code !== 'PLACES_AUTOCOMPLETE_NOT_CONFIGURED') ||
    google.body.predictions?.length
  ) {
    return NextResponse.json(google.body, {
      status: google.status,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  if (fallback !== 'geoapify' || !process.env.GEOAPIFY_API_KEY?.trim()) {
    return NextResponse.json(google.body, {
      status: google.status,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const cacheKey = buildAutocompleteCacheKey(input, country, 'geoapify');
  const cachedGeoapify = getCachedAutocomplete(cacheKey);
  if (cachedGeoapify) {
    return NextResponse.json(cachedGeoapify, {
      status: 200,
      headers: { 'Cache-Control': geoapifyCacheControl(sessionToken) },
    });
  }

  try {
    const predictions = await fetchGeoapifyPredictions(input, country);
    if (predictions.length > 0) {
      setCachedAutocomplete(cacheKey, { predictions });
    }
    return NextResponse.json(
      { predictions },
      {
        headers: {
          'Cache-Control':
            predictions.length > 0
              ? geoapifyCacheControl(sessionToken)
              : 'no-store',
        },
      }
    );
  } catch (error) {
    const status =
      error instanceof GeoapifyAutocompleteError ? error.status : 502;
    return NextResponse.json(
      {
        error:
          'Address suggestions are temporarily unavailable. Enter your full address manually.',
        code: 'ADDRESS_AUTOCOMPLETE_UNAVAILABLE',
      },
      { status, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
