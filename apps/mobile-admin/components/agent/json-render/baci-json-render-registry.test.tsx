import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

import { baciJsonRenderRegistry } from './baci-json-render-registry';

const baseCtx = {
  emit: vi.fn(),
  on: vi.fn(),
  bindings: undefined,
  loading: false,
};

describe('baciJsonRenderRegistry', () => {
  it('registers layout, typography, and commerce components and renders Card/Heading/Row/Column', () => {
    const { Card, Column, Row, Heading, Divider } = baciJsonRenderRegistry;

    render(
      <Card
        {...baseCtx}
        element={
          {
            type: 'Card',
            props: {
              title: 'Revenue Summary',
              subtitle: 'Store-wide',
              badge: 'Live',
              badgeTone: 'info',
            },
          } as never
        }
      >
        <Column
          {...baseCtx}
          element={{ type: 'Column', props: { gap: 8 } } as never}
        >
          <Row
            {...baseCtx}
            element={
              {
                type: 'Row',
                props: { justify: 'between', wrap: false },
              } as never
            }
          >
            <Heading
              {...baseCtx}
              element={
                {
                  type: 'Heading',
                  props: { text: 'May Overview', size: 'lg' },
                } as never
              }
            />
          </Row>
          <Divider
            {...baseCtx}
            element={{ type: 'Divider', props: { margin: 6 } } as never}
          />
        </Column>
      </Card>
    );

    expect(screen.getByText('Revenue Summary')).toBeTruthy();
    expect(screen.getByText('Store-wide')).toBeTruthy();
    expect(screen.getByText('Live')).toBeTruthy();
    expect(screen.getByText('May Overview')).toBeTruthy();
    expect(baciJsonRenderRegistry.ActionButton).toBeDefined();
    expect(baciJsonRenderRegistry.MetricTile).toBeDefined();
  });
});
