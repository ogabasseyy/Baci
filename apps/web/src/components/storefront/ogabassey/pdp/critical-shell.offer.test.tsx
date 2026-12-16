import './critical-shell.test-fixtures';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OgabasseyPdpCriticalShell } from './critical-shell';
import {
  defaultProduct,
  isBefore,
  renderCriticalShell,
} from './critical-shell.test-fixtures';

describe('Ogabassey offer visibility on small screens', () => {
  it('keeps the price and buying controls ahead of long copy on a priority product', () => {
    const { container } = renderCriticalShell(
      {
        id: '967242c8-41aa-4657-8fbe-5d3c0bb6a88b',
        slug: 'samsung-galaxy-s10',
        image:
          'https://cdn.ogabassey.com/core-assets/products/samsung-galaxy-s10-prism-white.png',
        descriptionExcerpt: 'Compare storage and condition.',
      },
      <button type="button">Add to cart</button>
    );
    expect(
      container.querySelector('picture source')?.getAttribute('sizes')
    ).toContain('26svh');
    expect(container.querySelector('picture img')?.getAttribute('sizes')).toBe(
      container.querySelector('picture source')?.getAttribute('sizes')
    );
    const price = container.querySelector('[data-ogabassey-pdp-price]');
    const buy = container.querySelector('button');
    const intro = container.querySelector('[data-ogabassey-pdp-intro]');
    expect(isBefore(price, buy)).toBe(true);
    expect(isBefore(buy, intro)).toBe(true);
    expect(
      container.querySelector('[data-ogabassey-pdp-compact]')
    ).toBeTruthy();
    expect(
      container.querySelectorAll('[data-ogabassey-pdp-intro]')
    ).toHaveLength(1);
  });

  it('uses the standard layout when a variant overrides a verified photo', () => {
    const { container } = render(
      <OgabasseyPdpCriticalShell
        initialImage="https://cdn.ogabassey.com/core-assets/products/variant.jpg"
        product={{
          ...defaultProduct,
          id: '967242c8-41aa-4657-8fbe-5d3c0bb6a88b',
          image:
            'https://cdn.ogabassey.com/core-assets/products/samsung-galaxy-s10-prism-white.png',
          descriptionExcerpt: 'Compare storage and condition.',
        }}
      />
    );
    expect(container.querySelector('[data-ogabassey-pdp-compact]')).toBeNull();
    expect(
      isBefore(
        container.querySelector('[data-ogabassey-pdp-intro]'),
        container.querySelector('[data-ogabassey-pdp-price]')
      )
    ).toBe(true);
  });

  it('keeps the original summary for any other product even with the same slug', () => {
    const { container } = renderCriticalShell({
      slug: 'samsung-galaxy-s10',
      descriptionExcerpt: 'Compare storage and condition.',
    });
    expect(container.querySelector('[data-ogabassey-pdp-compact]')).toBeNull();
    expect(
      isBefore(
        container.querySelector('[data-ogabassey-pdp-intro]'),
        container.querySelector('[data-ogabassey-pdp-price]')
      )
    ).toBe(true);
  });
});
