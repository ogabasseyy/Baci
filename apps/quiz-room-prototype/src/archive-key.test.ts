import { expect, it } from 'vitest';
import { archiveKey } from './archive-key';

const eventId = '11111111-1111-4111-8111-111111111111';
const seal = {
  eventId,
  roomId: `${eventId}:room-0000`,
  attemptCount: 0,
  roomChecksumSha256: 'a'.repeat(64),
};

it('builds the origin-compatible key for a UUID event and encodes every colon', () => {
  expect(archiveKey(seal)).toBe(
    `quiz-archive/v2/${eventId}/${eventId}%3Aroom-0000.ndjson`
  );
  expect(archiveKey({ ...seal, roomId: 'room:west:0000' })).toBe(
    `quiz-archive/v2/${eventId}/room%3Awest%3A0000.ndjson`
  );
});

it.each([
  { eventId: 'wrong/event' },
  { eventId: '..' },
  { roomId: 'room/0000' },
  { roomId: 'room%3A0000' },
  { roomId: 'room?0000' },
])('refuses an unsafe archive key %j', (fields) => {
  expect(() => archiveKey({ ...seal, ...fields })).toThrow(
    'Invalid room archive key'
  );
});
