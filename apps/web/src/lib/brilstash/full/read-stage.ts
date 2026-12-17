import { fullFeedMaxAgeMs } from '../../../config/brilstash-full';
import {
  type FullStage,
  fullStageSchema,
} from '../../../schemas/brilstash-full-stage';
import { stageDigest } from './stage-digest';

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
