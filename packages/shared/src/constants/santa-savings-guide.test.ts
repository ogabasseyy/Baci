import { describe, expect, it } from 'vitest';
import { SANTA_SAVINGS_GUIDE } from './santa-savings-guide';

describe('Santa savings guide', () => {
  it('distinguishes the chosen target from automatic approval with a concrete example', () => {
    const copy = SANTA_SAVINGS_GUIDE.map((item) => item.description).join(' ');
    expect(copy).toContain('₦80,000');
    expect(copy).toContain('₦95,000');
    expect(copy).toContain('₦100,000');
    expect(copy).toContain('25 December 2026, Lagos time');
    expect(copy).toContain('doesn’t guarantee a free device');
  });
});
