import { describe, expect, it } from '@jest/globals';
import {
  LAUNCH_AD_HORIZONTAL_PADDING,
  LAUNCH_AD_MAX_HEIGHT,
} from './launch-ad-bounds';

describe('launch-ad-bounds', () => {
  it('defines positive inner bounds that fit inside the 168px launch card', () => {
    expect(LAUNCH_AD_HORIZONTAL_PADDING).toBe(16);
    expect(LAUNCH_AD_MAX_HEIGHT).toBe(132);
    expect(LAUNCH_AD_MAX_HEIGHT).toBeLessThan(168);
  });
});
