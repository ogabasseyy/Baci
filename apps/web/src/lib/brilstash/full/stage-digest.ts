import { toBrilStashFeedItem } from '../../../schemas/brilstash-feed';
import type { FullStage } from '../../../schemas/brilstash-full-stage';
import { digestBrilStashPayload } from '../catalogue-snapshot';
import { fingerprint } from './fingerprint';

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
