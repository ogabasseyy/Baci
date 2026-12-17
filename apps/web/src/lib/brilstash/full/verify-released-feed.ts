import {
  BRILSTASH_FEED_PATH,
  BRILSTASH_PILOT_LISTING_LIMIT,
} from '../../../config/brilstash-feed';
import { OGABASSEY_URL } from '../../../config/ogabassey';
import { parseBrilStashBearer } from '../parse-bearer';
import { readStage } from './read-stage';
import { verifyFullFeed } from './verify';

// Reuse the ordered snapshot verifier, but never let CLI input select the host.
export async function verifyReleasedFeed(
  input: unknown,
  reviewed: string,
  token: string,
  read: (request: Request) => Promise<Response> = fetch
) {
  const stage = readStage(input);
  if (
    stage.digest !== reviewed ||
    stage.rejected.length ||
    stage.products.length <= BRILSTASH_PILOT_LISTING_LIMIT ||
    parseBrilStashBearer(`Bearer ${token}`) !== token
  )
    throw Error('Invalid release inputs');
  return await verifyFullFeed(stage, token, (req) => {
    const url = new URL(BRILSTASH_FEED_PATH, OGABASSEY_URL);
    url.search = new URL(req.url).search;
    return read(
      new Request(url, {
        headers: req.headers,
        redirect: 'error',
        signal: req.signal,
        cache: 'no-store',
      })
    );
  });
}
