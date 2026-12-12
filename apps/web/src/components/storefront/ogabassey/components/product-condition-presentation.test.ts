import { describe, expect, it } from 'vitest';
import { resolveProductConditionPresentation } from './product-condition-presentation';

describe('resolveProductConditionPresentation', () => {
  it('maps canonical conditions across nigerian_electronics and standard presets', () => {
    expect(
      resolveProductConditionPresentation('used', 'nigerian_electronics')
    ).toEqual({
      badgeClass: 'bg-stone-500',
      label: 'Tested UK Used',
    });

    expect(resolveProductConditionPresentation('used', 'standard')).toEqual({
      badgeClass: 'bg-stone-500',
      label: 'Used',
    });

    expect(
      resolveProductConditionPresentation('new', 'nigerian_electronics')
    ).toEqual({
      badgeClass: 'bg-gray-900',
      label: 'Brand New',
    });

    expect(
      resolveProductConditionPresentation('open_box', 'standard')
    ).toEqual({
      badgeClass: 'bg-indigo-600',
      label: 'Open Box',
    });
  });

  it('preserves multi-condition badge classes and raw labels', () => {
    expect(
      resolveProductConditionPresentation('New & Used', 'standard')
    ).toEqual({
      badgeClass: 'bg-purple-600',
      label: 'New & Used',
    });

    expect(
      resolveProductConditionPresentation('Multiple Conditions', 'standard')
    ).toEqual({
      badgeClass: 'bg-store-primary',
      label: 'Multiple Conditions',
    });
  });

  it('returns an undefined label and default neutral badge when condition is missing', () => {
    expect(resolveProductConditionPresentation(undefined, 'standard')).toEqual({
      badgeClass: 'bg-stone-500',
      label: undefined,
    });
  });
});
