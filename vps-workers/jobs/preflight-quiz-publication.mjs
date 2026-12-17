// The staged worker bundle runs before the candidate web checkout is active.
// Mirror the runtime destination and credential checks without loading app code.
export function quizPublicationProblems(env) {
  const problems = [];
  if (
    !/^https:\/\/baci-quiz-room-prototype\.ogabassey-ai\.workers\.dev\/?$/.test(
      env.QUIZ_EDGE_WORKER_URL?.trim() ?? ''
    )
  ) {
    problems.push(
      'QUIZ_EDGE_WORKER_URL must be the approved Cloudflare Quiz Worker'
    );
  }
  const publisher = env.QUIZ_EDGE_PUBLICATION_SECRET?.trim();
  if (
    !publisher ||
    !/^[a-f0-9]{64}$/.test(publisher) ||
    [
      env.QUIZ_INTERNAL_COORDINATOR_SECRET,
      env.CRON_SECRET,
      env.INTERNAL_API_SECRET,
    ].some((value) => value?.trim() === publisher)
  ) {
    problems.push(
      'QUIZ_EDGE_PUBLICATION_SECRET must be a dedicated 32-byte lowercase hex key'
    );
  }
  return problems;
}
