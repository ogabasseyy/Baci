'use client';

import { MessageSquareQuote } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useId, useState } from 'react';
import type { GooglePlacesReviewsResponse } from '@/lib/google-places-reviews';

type ReviewProps = { placeId: string; stamp?: boolean };

export function AccessStoreReviews({ placeId, stamp }: ReviewProps) {
  return <StoreReviews key={placeId} placeId={placeId} stamp={stamp} />;
}

type ReviewsState =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'ready'; data: GooglePlacesReviewsResponse };

function StoreReviews({ placeId, stamp }: ReviewProps) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<ReviewsState>({ status: 'idle' });
  const loading = state.status === 'loading';
  const result = state.status === 'ready' ? state.data : null;

  // This footer appears on every route. Only a shopper opening the panel
  // should trigger a request. Keep the result while the footer stays mounted.
  useEffect(() => {
    if (!loading) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(
          `/api/google-places/reviews?${new URLSearchParams({ placeId })}`,
          { signal: controller.signal }
        );
        if (!response.ok) throw new Error('Reviews unavailable');
        const data: GooglePlacesReviewsResponse = await response.json();
        if (
          !Array.isArray(data?.reviews) ||
          !Array.isArray(data.attributions)
        ) {
          throw new Error('Invalid reviews');
        }
        if (!controller.signal.aborted) setState({ status: 'ready', data });
      } catch {
        if (!controller.signal.aborted) setState({ status: 'error' });
      }
    }
    void load();
    return () => controller.abort();
  }, [loading, placeId]);

  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=Ogabassey&query_place_id=${encodeURIComponent(placeId)}`;
  return (
    <section
      className="oa-store-reviews"
      aria-label="Store reviews from Google"
    >
      <p className="oa-footer-kicker">{stamp ? <><MessageSquareQuote size={17} aria-hidden="true" /> Google reviews</> : 'The people have their say'}</p>
      <h2>{stamp ? 'What shoppers say.' : 'Reviews don’t lie.'}</h2>
      <p>Real experiences with our store. Straight from Google Maps.</p>
      <div className="oa-review-actions">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => {
            setExpanded(!expanded);
            if (state.status === 'idle') setState({ status: 'loading' });
          }}
        >
          {expanded ? 'Hide Google reviews' : 'Show Google reviews'}
        </button>
        <a
          href={result?.googleMapsUrl || mapsUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          Read reviews on Google Maps ↗
        </a>
      </div>
      <div hidden={!expanded} id={panelId}>
        {loading ? <p role="status">Loading Google reviews…</p> : null}
        {state.status === 'error' ? (
          <>
            <p role="status">Google reviews are unavailable right now.</p>
            <button
              type="button"
              className="underline min-h-11"
              onClick={() => setState({ status: 'loading' })}
            >
              Try again
            </button>
          </>
        ) : null}
        {result ? (
          <p>
            <strong>{result.rating} / 5</strong> · {result.totalReviews} reviews
            · Most relevant
          </p>
        ) : null}
        {result ? (
          <div className="oa-store-review-list">
            {result.reviews.map((review) => (
              <article key={`${review.authorName}-${review.timestamp}`}>
                <a
                  href={review.authorUrl || mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {review.authorPhoto ? (
                    <Image
                      src={review.authorPhoto}
                      alt={`${review.authorName} profile photo`}
                      width={32}
                      height={32}
                      unoptimized
                      loading="lazy"
                      style={{
                        borderRadius: '50%',
                        display: 'inline-block',
                        marginRight: 8,
                        verticalAlign: 'middle',
                      }}
                    />
                  ) : null}
                  {review.authorName}
                </a>
                <p role="img" aria-label={`${review.rating} out of 5 stars`}>
                  {'★'.repeat(
                    Math.max(0, Math.min(5, Math.round(review.rating)))
                  )}
                </p>
                <small>{review.relativeTime}</small>
                {review.text ? <blockquote>{review.text}</blockquote> : null}
                <a
                  href={review.googleMapsUri || mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View on Google Maps ↗
                </a>
              </article>
            ))}
          </div>
        ) : null}
        {result?.attributions.map((attribution) => (
          <p key={`${attribution.provider}-${attribution.providerUri}`}>
            {attribution.providerUri ? (
              <a href={attribution.providerUri}>{attribution.provider}</a>
            ) : (
              attribution.provider
            )}
          </p>
        ))}
      </div>
    </section>
  );
}
