import { timingSafeEqual } from 'node:crypto';
import {
  BRILSTASH_FEED_PATH,
  BRILSTASH_PARTNER_PRICE_FLOOR,
} from '../../../config/brilstash-feed';
import { fullFeedMaxAgeMs } from '../../../config/brilstash-full';
import { toBrilStashFeedItem } from '../../../schemas/brilstash-feed';
import { parseBrilStashFeedQuery } from '../../../schemas/brilstash-feed-query';
import { parseBrilStashBearer } from '../parse-bearer';
import { readStage } from './integrity';

// One reader per immutable generation. There is no live pointer to change
// between page requests and no path to the partner credential store.
export function createFullFeed(
  input: unknown,
  token: string
): (req: Request) => Response {
  const stage = readStage(input);
  if (parseBrilStashBearer(`Bearer ${token}`) !== token)
    throw Error('Invalid verification token');
  const expected = Buffer.from(token);
  const products = stage.products.map(toBrilStashFeedItem);
  const expiresAt = Date.parse(stage.sourceTime) + fullFeedMaxAgeMs;
  return (req) => {
    const headers = new Headers({ 'Cache-Control': 'no-store' });
    const fail = (status: number) => new Response(null, { status, headers });
    const url = new URL(req.url);
    if (url.pathname !== BRILSTASH_FEED_PATH) return fail(404);
    if (req.method !== 'GET') return fail(405);
    const key = Buffer.from(
      parseBrilStashBearer(req.headers.get('authorization')) ?? ''
    );
    if (key.length !== expected.length || !timingSafeEqual(key, expected))
      return fail(401);
    const query = parseBrilStashFeedQuery(url.searchParams);
    if (!query || query.min_price !== BRILSTASH_PARTNER_PRICE_FLOOR)
      return fail(400);
    const pin = req.headers.get('X-Catalogue-Digest');
    if ((query.page > 1 || pin !== null) && pin !== stage.digest)
      return fail(400);
    if (Date.now() >= expiresAt) return fail(503);
    const offset = (query.page - 1) * query.limit;
    headers.set('X-Total-Count', String(products.length));
    headers.set(
      'X-Total-Pages',
      String(Math.ceil(products.length / query.limit))
    );
    headers.set('X-Catalogue-Digest', stage.digest);
    return Response.json(products.slice(offset, offset + query.limit), {
      headers,
    });
  };
}
