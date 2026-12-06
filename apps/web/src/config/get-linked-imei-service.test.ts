import { describe, expect, it } from 'vitest';
import { getLinkedImeiService } from './get-linked-imei-service';

describe('getLinkedImeiService', () => {
  it.each([
    ['#sim-lock', 'simLock'],
    ['#blacklist', 'blacklist'],
    ['#phone-model', 'basic'],
    ['#icloud', 'icloud'],
    [' #SIM-LOCK ', 'simLock'],
    ['#%73im-lock?utm_source=email', 'simLock'],
    ['#blacklist#details', 'blacklist'],
  ])('maps %s to %s', (fragment, tier) => {
    expect(getLinkedImeiService(fragment)).toBe(tier);
  });

  it.each([
    '',
    'sim-lock',
    '#unknown',
    '#%FF',
    '#__proto__',
    '#constructor',
  ])('gives no tier for %s', (fragment) => {
    expect(getLinkedImeiService(fragment)).toBeNull();
  });
});
