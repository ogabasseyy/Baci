import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AfricanSantaLauncherIcon } from './african-santa-launcher-icon';

describe('AfricanSantaLauncherIcon', () => {
  it('renders an inline decorative vector SVG with no nested bitmap images', () => {
    const { container } = render(
      <AfricanSantaLauncherIcon className="test-santa-svg" />
    );

    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('focusable', 'false');
    expect(svg).toHaveAttribute('viewBox', '0 0 2829.33 2829.33');
    expect(svg).toHaveClass('test-santa-svg');
    expect(svg?.querySelector('image')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(svg?.querySelectorAll('path').length).toBeGreaterThan(10);
  });
});
