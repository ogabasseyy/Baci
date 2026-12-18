import { describe, expect, it } from 'vitest';
import { OGABASSEY_DEFAULT_VISION } from './ogabassey-default-vision';

describe('OGABASSEY_DEFAULT_VISION', () => {
  it('describes digital inclusion and reducing electronic waste', () => {
    expect(OGABASSEY_DEFAULT_VISION).toContain('reduce electronic waste');
  });
});
