import { expect, it } from 'vitest';
import { isArchiveEventId } from './is-archive-event-id';

it('accepts a simple event ID and refuses reserved path segments', () => {
  expect(isArchiveEventId('event-1_v2')).toBe(true);
  for (const id of [
    '',
    '.',
    '..',
    'event/1',
    'event\\1',
    'event%2F1',
    'event:1',
  ]) {
    expect(isArchiveEventId(id), id).toBe(false);
  }
});
