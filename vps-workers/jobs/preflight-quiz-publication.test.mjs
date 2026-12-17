import assert from 'node:assert/strict';
import { it } from 'node:test';
import { quizPublicationProblems } from './preflight-quiz-publication.mjs';

const commonEnv = {
  QUIZ_EDGE_WORKER_URL:
    'https://baci-quiz-room-prototype.ogabassey-ai.workers.dev',
  QUIZ_EDGE_PUBLICATION_SECRET: 'a'.repeat(64),
};
it('blocks activation without an independent publisher key and the direct Worker origin', () => {
  assert.deepEqual(quizPublicationProblems(commonEnv), []);
  for (const override of [
    { QUIZ_EDGE_WORKER_URL: 'https://usebaci.com' },
    { QUIZ_EDGE_WORKER_URL: `${commonEnv.QUIZ_EDGE_WORKER_URL}.evil.invalid` },
    { QUIZ_EDGE_PUBLICATION_SECRET: '' },
    { QUIZ_EDGE_PUBLICATION_SECRET: 'short' },
    {
      QUIZ_INTERNAL_COORDINATOR_SECRET: commonEnv.QUIZ_EDGE_PUBLICATION_SECRET,
    },
  ]) {
    const problems = quizPublicationProblems({
      ...commonEnv,
      ...override,
    });
    assert.ok(problems.some((problem) => problem.includes('QUIZ_EDGE')));
    assert.ok(
      !problems.join(' ').includes(commonEnv.QUIZ_EDGE_PUBLICATION_SECRET)
    );
  }
});
