import { expect, it } from 'vitest';
import { archivePartKey } from './archive-part-key';

it('preserves the encoded room root and appends the numbered part suffix', () => {
  expect(
    archivePartKey('quiz-archive/v2/event/event%3Aroom-0000.ndjson', 12)
  ).toBe('quiz-archive/v2/event/event%3Aroom-0000.ndjson.parts/12.ndjson');
});
