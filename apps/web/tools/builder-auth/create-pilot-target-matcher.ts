import type { BuilderPilotAdmission } from './pilot-policy.ts';

export function createPilotTargetMatcher(pilot?: BuilderPilotAdmission) {
  return async (actorUserId: string, merchantId: string) => {
    if (!pilot) return true;
    if (actorUserId === pilot.ownerId) return merchantId === pilot.merchantId;
    const enrolled = await pilot.readEnrolledTarget?.(actorUserId);
    return (
      enrolled?.actorUserId === actorUserId &&
      enrolled.merchantId === merchantId
    );
  };
}
