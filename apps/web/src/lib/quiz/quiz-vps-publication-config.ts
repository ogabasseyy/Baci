// Pin the only destination for the dedicated VPS publication credential.
// Keep in sync with the standalone release preflight in vps-workers/jobs.
export const QUIZ_PUBLICATION_ORIGIN =
  'https://baci-quiz-room-prototype.ogabassey-ai.workers.dev';

export function getQuizVpsPublicationSecret(env: Partial<NodeJS.ProcessEnv>) {
  const url = env.QUIZ_EDGE_WORKER_URL?.trim();
  const key = env.QUIZ_EDGE_PUBLICATION_SECRET?.trim();
  if (
    (url !== QUIZ_PUBLICATION_ORIGIN &&
      url !== `${QUIZ_PUBLICATION_ORIGIN}/`) ||
    !key ||
    !/^[a-f0-9]{64}$/.test(key) ||
    [
      env.QUIZ_INTERNAL_COORDINATOR_SECRET,
      env.CRON_SECRET,
      env.INTERNAL_API_SECRET,
    ].some((value) => value?.trim() === key)
  )
    return undefined;
  return key;
}
