import { readManifestAttempt } from './manifest-attempt-reader';
import { readManifestLeaderboard } from './manifest-leaderboard-reader';

type Lookup = (name: string) => {
  fetch(url: string, init: RequestInit): Promise<Response>;
};

export function handleManifestArchiveRead(
  request: Request,
  path: string,
  {
    secret,
    countShards,
    getShard,
    getRoom,
  }: {
    secret?: string;
    countShards: () => number;
    getShard: Lookup;
    getRoom: Lookup;
  }
): Promise<Response> | null {
  if (request.method !== 'POST') return null;
  if (path === '/api/quiz/admin/manifest-attempt')
    return readManifestAttempt(
      request,
      secret,
      countShards(),
      getShard,
      getRoom
    );
  if (path === '/api/quiz/admin/manifest-leaderboard')
    return readManifestLeaderboard(request, secret, countShards(), getShard);
  return null;
}
