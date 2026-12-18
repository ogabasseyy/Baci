export const quizArchiveLaunchApprovalRequired = {
  rpcCode: 'QZ074',
  failure: {
    code: 'QUIZ_EDGE_ARCHIVE_APPROVAL_REQUIRED',
    message: 'This quiz needs archive retention approval before launch.',
    ok: false,
  },
} as const;
