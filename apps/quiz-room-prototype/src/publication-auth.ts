import { constantTimeEqualStrings } from './crypto';
import { verifyInternalCoordinatorAuth } from './ticket';

export interface PublicationBindings {
  QUIZ_INTERNAL_COORDINATOR_SECRET?: string;
  QUIZ_EDGE_PUBLICATION_SECRET?: string;
}

export interface PublicationCredentials {
  coordinatorSecret?: string | undefined;
  publicationSecret?: string | undefined;
}

export function getPublicationCredentials(
  env: PublicationBindings
): PublicationCredentials {
  return {
    coordinatorSecret: env.QUIZ_INTERNAL_COORDINATOR_SECRET,
    publicationSecret: env.QUIZ_EDGE_PUBLICATION_SECRET,
  };
}

// Accepted only by the result, privacy, schedule and cursor handlers. Keep
// the general coordinator verifier unchanged for room and control operations.
export function verifyQuizPublicationAuth(
  authorization: string | null,
  { coordinatorSecret, publicationSecret }: PublicationCredentials
): void {
  const scoped = publicationSecret?.trim();
  if (
    scoped &&
    /^[a-f0-9]{64}$/.test(scoped) &&
    constantTimeEqualStrings(authorization ?? '', `Bearer ${scoped}`)
  )
    return;
  verifyInternalCoordinatorAuth(authorization, coordinatorSecret);
}
