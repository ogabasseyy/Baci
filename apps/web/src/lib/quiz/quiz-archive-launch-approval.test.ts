import { expect, it } from 'vitest';
import { quizArchiveLaunchApprovalRequired } from './quiz-archive-launch-approval';

it('maps the database approval error to the public quiz launch contract', () => {
  const { rpcCode, failure } = quizArchiveLaunchApprovalRequired;

  expect(rpcCode).toBe('QZ074');
  expect(failure).toStrictEqual({
    code: 'QUIZ_EDGE_ARCHIVE_APPROVAL_REQUIRED',
    message: 'This quiz needs archive retention approval before launch.',
    ok: false,
  });
  expect(failure.message).not.toContain(rpcCode);
});
