import { describe, expect, it } from 'vitest';
import { changeClaim } from './admission-claim-state';

describe('fenced admission claims', () => {
  it('retains a committed claim after late abandonment', () => {
    const pending = changeClaim(undefined, 'reserve');
    const committed = changeClaim(pending, 'commit');
    expect(changeClaim(committed, 'release')).toBe('committed');
  });
  it('rejects a delayed reserve after release arrived first', () => {
    expect(changeClaim(changeClaim(undefined, 'release'), 'reserve')).toBe(
      'released'
    );
  });
});
