import { expect, it } from 'vitest';
import { archiveSignaturePayload } from './archive-signature-payload';

it('signs the archive receipt fields in the origin wire order', () => {
  const digest = 'a'.repeat(64);
  const root = 'b'.repeat(64);
  const seal = {
    eventId: 'event',
    roomId: 'event:room-0000',
    attemptCount: 12,
    roomChecksumSha256: digest,
  };
  expect(archiveSignaturePayload(seal, 'archive/root.ndjson', root)).toBe(
    JSON.stringify([
      'event',
      'event:room-0000',
      12,
      digest,
      'archive/root.ndjson',
      root,
    ])
  );
});
