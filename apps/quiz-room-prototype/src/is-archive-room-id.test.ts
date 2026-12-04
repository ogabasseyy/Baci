import { expect, it } from 'vitest';
import { isArchiveRoomId } from './is-archive-room-id';

it('accepts room colons and refuses pre-escaped or path-changing input', () => {
  expect(isArchiveRoomId('event-1:room-0000')).toBe(true);
  for (const room of [
    '',
    'event/room',
    'event\\room',
    'event%3Aroom',
    'event?room',
  ]) {
    expect(isArchiveRoomId(room), room).toBe(false);
  }
});
