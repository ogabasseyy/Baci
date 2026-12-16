import { describe, expect, it } from 'vitest';
import { OGABASSEY_DEFAULT_MISSION } from './ogabassey-default-mission';

describe('OGABASSEY_DEFAULT_MISSION', () => {
  it('describes flexible payments and pre-owned affordability', () => {
    expect(OGABASSEY_DEFAULT_MISSION).toContain('spread payments over time');
  });
});
