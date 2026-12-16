import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  BRILSTASH_FEED_PROBE_TIMEOUT_MS,
  BRILSTASH_FULL_FEED_QUERY,
} from '../../config/brilstash-feed';
import {
  brilStashApprovedPayloadSchema,
  brilStashFeedResponseSchema,
  toBrilStashFeedItem,
} from '../../schemas/brilstash-feed';
import {
  type BrilStashProbeState,
  brilStashProbeStateSchema,
} from '../../schemas/brilstash-probe-state';
import { digestBrilStashPayload } from './catalogue-snapshot';
import { createBrilStashPageCorrelation } from './page-correlation';
import { readFeedJson } from './read-feed-json';

const failure = 'BrilStash feed verification failed';

export async function verifyBrilStashFeed(
  target: URL,
  bearer: string,
  dependencies: {
    readState: () => Promise<BrilStashProbeState>;
    fetchFeed: typeof fetch;
    readApprovedPayload: () => Promise<unknown>;
  }
) {
  try {
    const before = brilStashProbeStateSchema.parse(
      await dependencies.readState()
    );
    // Phones and Phones & Tablets share a wire label. Verify the original
    // digest first, then compare the response to its exact forward projection.
    const approved = brilStashApprovedPayloadSchema.parse(
      await dependencies.readApprovedPayload()
    );
    if (
      approved.length !== before.totalCount ||
      digestBrilStashPayload(approved) !== before.payloadDigest
    )
      throw new Error(failure);
    const response = await dependencies.fetchFeed(target, {
      redirect: 'error',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      signal: AbortSignal.timeout(BRILSTASH_FEED_PROBE_TIMEOUT_MS),
    });
    const requestId = z.uuid().parse(response.headers.get('X-Request-Id'));
    const expectedPages = Math.ceil(
      before.totalCount / BRILSTASH_FULL_FEED_QUERY.limit
    );
    if (
      response.status !== 200 ||
      expectedPages !== 1 ||
      response.headers.get('X-Total-Pages') !== String(expectedPages) ||
      response.headers.get('X-Total-Count') !== String(before.totalCount) ||
      response.headers.get('X-Baci-Catalogue-Correlation') !==
        createBrilStashPageCorrelation(requestId, before)
    ) {
      await response.body?.cancel();
      throw new Error(failure);
    }

    const wire = await readFeedJson(response);
    brilStashFeedResponseSchema.parse(wire);
    if (!isDeepStrictEqual(wire, approved.map(toBrilStashFeedItem)))
      throw new Error(failure);

    const after = brilStashProbeStateSchema.parse(
      await dependencies.readState()
    );
    if (!isDeepStrictEqual(before, after)) throw new Error(failure);
    return { ...after, requestId, feedUrl: target.href };
  } catch {
    throw new Error(failure);
  }
}
