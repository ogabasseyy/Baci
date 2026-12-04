import type { Pool } from 'pg';
import { createPilotTargetMatcher } from '../../builder-auth/create-pilot-target-matcher';

export function createVerifierTargetMatcher(
  pool: Pick<Pool, 'query'>,
  pilot: { ownerId: string; merchantId: string; enrollmentId?: string }
) {
  return async (actorUserId: string, merchantId: string) =>
    createPilotTargetMatcher({
      ...pilot,
      async readEnrolledTarget() {
        if (!pilot.enrollmentId) return null;
        const result = await pool.query<{ admitted: boolean }>(
          'SELECT experience_authorization.verify_builder_pilot_enrollment($1,$2,$3) AS admitted',
          [pilot.enrollmentId, actorUserId, merchantId]
        );
        return result.rows[0]?.admitted === true
          ? { actorUserId, merchantId }
          : null;
      },
    })(actorUserId, merchantId);
}
