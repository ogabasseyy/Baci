import { describe, expect, it } from 'vitest';
import { READ_CAPABILITY_DESCRIPTORS } from './capability-read-descriptors';

describe('READ_CAPABILITY_DESCRIPTORS', () => {
  it('registers all 6 Phase 1 read/navigation capabilities with read effect and low risk', () => {
    const ids = READ_CAPABILITY_DESCRIPTORS.map((d) => d.id);
    expect(ids).toEqual([
      'getDailyBriefing',
      'getFailedCheckouts',
      'listOrders',
      'getOrderDetails',
      'searchProducts',
      'navigateToScreen',
    ]);
    for (const d of READ_CAPABILITY_DESCRIPTORS) {
      expect(d.effect).toBe('read');
      expect(d.risk).toBe('low');
      expect(d.version).toBeGreaterThanOrEqual(1);
    }
  });
});
