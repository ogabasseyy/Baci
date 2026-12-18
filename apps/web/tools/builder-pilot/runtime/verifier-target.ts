import type { Pool } from 'pg';
import { createPilotTargetMatcher } from '../../builder-auth/create-pilot-target-matcher';
import { selfServiceId } from '../../builder-auth/self-service-id';

export function createVerifierTargetMatcher(
  pool: Pick<Pool, 'query'>,
  pilot: {
    ownerId: string;
    merchantId: string;
    enrollmentId?: string;
    selfService?: boolean;
  }
) {
  return async (actorUserId: string, merchantId: string) =>
    createPilotTargetMatcher({
      ...pilot,
      async readEnrolledTarget() {
        if (!pilot.enrollmentId) return null;
        const verify = (id: string) =>
          pool.query<{ admitted: boolean }>(
            'SELECT experience_authorization.verify_builder_pilot_enrollment($1,$2,$3) AS admitted',
            [id, actorUserId, merchantId]
          );
        let result = await verify(pilot.enrollmentId);
        if (pilot.selfService && result.rows[0]?.admitted !== true)
          result = await verify(selfServiceId(pilot.enrollmentId, actorUserId));
        return result.rows[0]?.admitted === true
          ? { actorUserId, merchantId }
          : null;
      },
    })(actorUserId, merchantId);
}
