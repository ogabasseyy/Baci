import { createHash } from 'node:crypto';
import { fullFeedMaxAgeMs } from '../../../config/brilstash-full';
import { toBrilStashFeedItem } from '../../../schemas/brilstash-feed';
import {
  type FullStage,
  fullStageSchema,
} from '../../../schemas/brilstash-full-stage';
import { digestBrilStashPayload } from '../catalogue-snapshot';

export function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function stageDigest(stage: Omit<FullStage, 'digest'>): string {
  return fingerprint([
    stage.merchantId,
    stage.installationId,
    stage.sourceTime,
    stage.pilotDigest,
    stage.belowFloor,
    stage.rejected,
    stage.products.map(toBrilStashFeedItem),
    Object.entries(stage.identities).sort(([a], [b]) => a.localeCompare(b)),
    digestBrilStashPayload(stage.products),
  ]);
}
export function readStage(input: unknown, fresh = true): FullStage {
  const stage = fullStageSchema.parse(input);
  const age = Date.now() - Date.parse(stage.sourceTime);
  if (
    stageDigest(stage) !== stage.digest ||
    age < 0 ||
    (fresh && age >= fullFeedMaxAgeMs)
  )
    throw Error('Invalid or expired catalogue');
  return stage;
}
