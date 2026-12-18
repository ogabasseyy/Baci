import { expect, it } from 'vitest';
import { fingerprint } from './fingerprint';

it('hashes the exact JSON representation with SHA-256', () => {
  expect(fingerprint({})).toBe(
    '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a'
  );
  expect(fingerprint(1)).not.toBe(fingerprint('1'));
});
