import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import TrackOrderLayout, { metadata } from './layout';

describe('TrackOrderLayout', () => {
  it('marks order-tracking lookups as non-indexable', () => {
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });

  it('preserves merchant theme colors in the OgaBassey treatment', () => {
    const css = readFileSync(
      resolve(__dirname, 'tracking-editorial.css'),
      'utf8'
    );
    const editorial = css.match(
      /\.order-tracking\.ogabassey-tracking\s*\{([^}]*)\}/
    )?.[1];
    expect(editorial).toContain('max-width');
    expect(editorial).not.toMatch(/--tracking-(card|ink|accent|active)/);
    const hover = css.match(/\.tracking-submit:hover\s*\{([^}]*)\}/)?.[1];
    expect(hover).not.toMatch(/background:\s*#/);
  });

  it('renders children without adding a page-owned loading fallback', () => {
    render(
      <TrackOrderLayout>
        <div>Track order form</div>
      </TrackOrderLayout>
    );

    expect(screen.getByText('Track order form')).toBeInTheDocument();
    expect(screen.queryByText(/loading/i)).toBeNull();
  });
});
