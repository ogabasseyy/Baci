export class ArchiveWinnerIneligibleError extends Error {
  static readonly reason = 'Staged archive winner is no longer eligible';

  constructor(readonly retryAfterMs?: number) {
    super(ArchiveWinnerIneligibleError.reason);
  }
}
