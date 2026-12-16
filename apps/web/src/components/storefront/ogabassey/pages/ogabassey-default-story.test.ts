import { describe, expect, it } from 'vitest';
import { OGABASSEY_DEFAULT_STORY } from './ogabassey-default-story';

describe('OGABASSEY_DEFAULT_STORY', () => {
  it('includes Ogabassey Services Limited, Repair Service, and IMEI verification copy', () => {
    expect(OGABASSEY_DEFAULT_STORY).toContain('Ogabassey Services Limited');
    expect(OGABASSEY_DEFAULT_STORY).toContain('Ogabassey Repair Service');
    expect(OGABASSEY_DEFAULT_STORY).toContain('IMEI verification');
  });
});
