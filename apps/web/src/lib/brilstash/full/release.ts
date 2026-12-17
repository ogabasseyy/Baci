import { createHash, randomBytes } from 'node:crypto';
import { BRILSTASH_PILOT_LISTING_LIMIT } from '../../../config/brilstash-feed';
import { readStage } from './read-stage';
import { createFullFeed } from './serve';
import { verifyFullFeed } from './verify';

export async function prepareRelease(
  file: string,
  reviewed: string,
  reference: string,
  mode: 'manual' | 'automatic' = 'manual'
) {
  const stage = readStage(JSON.parse(file));
  if (
    !/^[a-zA-Z0-9_-]{1,120}$/.test(reference) ||
    stage.digest !== reviewed ||
    stage.rejected.length ||
    stage.products.length <= BRILSTASH_PILOT_LISTING_LIMIT ||
    (mode !== 'automatic' && stage.products.some((p) => p.stock_quantity < 1))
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
