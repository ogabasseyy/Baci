import { createHash, randomBytes } from 'node:crypto';
import {
  BRILSTASH_FEED_PATH,
  BRILSTASH_PILOT_LISTING_LIMIT,
} from '../../../config/brilstash-feed';
import { OGABASSEY_URL } from '../../../config/ogabassey';
import { parseBrilStashBearer } from '../parse-bearer';
import { readStage } from './integrity';
import { createFullFeed } from './serve';
import { verifyFullFeed } from './verify';

export async function prepareRelease(
  file: string,
  reviewed: string,
  reference: string
) {
  const stage = readStage(JSON.parse(file));
  if (
    !/^[a-zA-Z0-9_-]{1,120}$/.test(reference) ||
    stage.digest !== reviewed ||
    stage.rejected.length ||
    stage.products.length <= BRILSTASH_PILOT_LISTING_LIMIT ||
    stage.products.some((p) => p.stock_quantity < 1)
  )
    throw Error('Release not qualified');
  const token = randomBytes(32).toString('base64url');
  const receipt = await verifyFullFeed(
    stage,
    token,
    createFullFeed(stage, token)
  );
  const hash = createHash('sha256').update(file).digest('hex');
  // COPY keeps the private artifact out of command lines and query text.
  const sql = `BEGIN;
CREATE TEMP TABLE candidate (encoded text) ON COMMIT DROP;
COPY candidate FROM STDIN;
${Buffer.from(file).toString('base64')}
\\.
SELECT private.release_brilstash_full(convert_from(decode(encoded,'base64'),'UTF8'),'${reviewed}','${hash}','${reference}') FROM candidate;
COMMIT;
`;
  return { ...receipt, hash, sql };
}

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
