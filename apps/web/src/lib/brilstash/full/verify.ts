import { isDeepStrictEqual } from 'node:util';
import {
  BRILSTASH_FEED_PATH,
  BRILSTASH_FEED_PROBE_TIMEOUT_MS,
  BRILSTASH_FULL_FEED_QUERY,
  BRILSTASH_PARTNER_PRICE_FLOOR,
} from '../../../config/brilstash-feed';
import {
  brilStashFeedResponseSchema,
  toBrilStashFeedItem,
} from '../../../schemas/brilstash-feed';
import { readFeedJson } from '../read-feed-json';
import { readStage } from './integrity';

export async function verifyFullFeed(
  input: unknown,
  token: string,
  read: (req: Request) => Response | Promise<Response>,
  origin = 'http://127.0.0.1'
): Promise<{ products: number; pages: number }> {
  const stage = readStage(input);
  const limit = BRILSTASH_FULL_FEED_QUERY.limit;
  const pages = Math.ceil(stage.products.length / limit);
  if (new URL(origin).hostname !== '127.0.0.1')
    throw Error('Only loopback previews are permitted');
  for (let page = 1; page <= pages; page++) {
    const url = new URL(BRILSTASH_FEED_PATH, origin);
    url.search = new URLSearchParams({
      page: String(page),
      limit: String(limit),
      min_price: String(BRILSTASH_PARTNER_PRICE_FLOOR),
    }).toString();
    const res = await read(
      new Request(url, {
        headers: {
          ...(page > 1 ? { 'X-Catalogue-Digest': stage.digest } : {}),
          Authorization: `Bearer ${token}`,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(BRILSTASH_FEED_PROBE_TIMEOUT_MS),
      })
    );
    const expected = stage.products
      .slice((page - 1) * limit, page * limit)
      .map(toBrilStashFeedItem);
    if (
      res.status !== 200 ||
      res.headers.get('X-Catalogue-Digest') !== stage.digest ||
      res.headers.get('X-Total-Pages') !== String(pages) ||
      res.headers.get('X-Total-Count') !== String(stage.products.length)
    )
      throw Error(`Incorrect catalogue headers on page ${page}`);
    const rows = await readFeedJson(res);
    if (
      !brilStashFeedResponseSchema.safeParse(rows).success ||
      !isDeepStrictEqual(rows, expected)
    )
      throw Error(`Incorrect catalogue on page ${page}`);
  }
  return { products: stage.products.length, pages };
}
