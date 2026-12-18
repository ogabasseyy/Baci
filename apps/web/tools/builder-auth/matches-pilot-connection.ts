import { matchesBuilderPilotTarget } from './matches-builder-pilot-target.ts';
import type {
  BuilderPilotTarget,
  ReadEnrolledPilotTarget,
} from './pilot-policy.ts';

export async function matchesPilotConnection(
  row: Parameters<typeof matchesBuilderPilotTarget>[0],
  pilot: BuilderPilotTarget,
  readEnrolledTarget?: ReadEnrolledPilotTarget
) {
  if (matchesBuilderPilotTarget(row, pilot)) return true;
  if (!readEnrolledTarget || row.actorUserId === pilot.actorUserId)
    return false;
  const enrolled = await readEnrolledTarget(row.actorUserId);
  return enrolled !== null && matchesBuilderPilotTarget(row, enrolled);
}
