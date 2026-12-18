const santaWishWindowNoticeMaxLength = 200;

export function parseSantaWishWindowNotice(body: unknown): string | null {
  if (
    !body ||
    typeof body !== 'object' ||
    !('code' in body) ||
    body.code !== 'SANTA_WISHES_NOT_OPEN'
  ) {
    return null;
  }
  const message =
    'message' in body && typeof body.message === 'string'
      ? body.message.trim()
      : '';
  return message && message.length <= santaWishWindowNoticeMaxLength
    ? message
    : 'Santa is not taking wishes right now. You can still ask us a question.';
}
