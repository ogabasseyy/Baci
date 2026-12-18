import { describe, expect, it } from 'vitest';
import { stripTrackingParams } from './strip-tracking-params';

describe('stripTrackingParams', () => {
  it.each([
    'fbclid',
    'gclid',
    'gclsrc',
    'dclid',
    'msclkid',
    'srsltid',
    'utm_source',
    'utm_custom',
  ])('removes all occurrences of %s', (name) => {
    const params = new URLSearchParams([
      [name, 'first'],
      ['page', '2'],
      [name, 'second'],
    ]);
    stripTrackingParams(params);
    expect([...params]).toEqual([['page', '2']]);
  });

  it('keeps unrelated filters, their order and repeated values', () => {
    const params = new URLSearchParams(
      'graphics=amd&utm_source=social&graphics=intel&fbclid=x&brand=&q=utm_campaign&not_utm_source=y'
    );
    stripTrackingParams(params);
    expect([...params]).toEqual([
      ['graphics', 'amd'],
      ['graphics', 'intel'],
      ['brand', ''],
      ['q', 'utm_campaign'],
      ['not_utm_source', 'y'],
    ]);
  });

  it('leaves an empty query empty', () => {
    const params = new URLSearchParams();
    stripTrackingParams(params);
    expect(params.toString()).toBe('');
  });
});
