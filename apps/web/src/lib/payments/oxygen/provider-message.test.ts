import { describe, expect, it } from 'vitest';
import { normalizedOxygenProviderMessage } from './provider-message';

describe('normalizedOxygenProviderMessage', () => {
  it('trims whitespace, collapses spaces, strips trailing punctuation, and lowercases', () => {
    expect(
      normalizedOxygenProviderMessage({
        providerMessage: '  BVN   already exists!! ',
      })
    ).toBe('bvn already exists');
  });

  it('returns undefined when providerMessage is absent', () => {
    expect(
      normalizedOxygenProviderMessage({ providerMessage: undefined })
    ).toBeUndefined();
  });
});
