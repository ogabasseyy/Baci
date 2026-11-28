import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RoadmapStrip } from '@/components/landing/roadmap-strip';
import { PLATFORM_ROADMAP_FEATURES } from '@/config/platform-features';

describe('RoadmapStrip', () => {
  it('renders every roadmap item with its explicit non-GA status badge', () => {
    render(<RoadmapStrip />);

    expect(
      screen.getByText(/On the Roadmap · Coming Soon/i)
    ).toBeInTheDocument();

    for (const item of PLATFORM_ROADMAP_FEATURES) {
      expect(screen.getByText(item.title)).toBeInTheDocument();
    }
  });
});
