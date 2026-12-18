import { describe, expect, it } from 'vitest';
import { SANTA_EMAIL_HEAD_STYLES } from './santa-2026-styles';

describe('santa-2026-styles', () => {
  it('includes dark-mode media queries, Outlook [data-ogsc] selectors, and Gmail blend guards', () => {
    expect(SANTA_EMAIL_HEAD_STYLES).toContain(
      '@media (prefers-color-scheme: dark)'
    );
    expect(SANTA_EMAIL_HEAD_STYLES).toContain('[data-ogsc]');
    expect(SANTA_EMAIL_HEAD_STYLES).toContain('.gmail-blend-screen');
    expect(SANTA_EMAIL_HEAD_STYLES).toContain('.dm-santa-tile');
  });
});
