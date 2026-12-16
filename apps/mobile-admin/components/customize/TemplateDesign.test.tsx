import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { applyTemplateDesign, defaults } from './design';
import { TemplateDesign } from './TemplateDesign';

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('./StorefrontCanvas', () => ({ canvasOrigin: () => '' }));
vi.mock('react-native', async () => {
  const { createCustomizeReactNativeMock } = await import(
    './customize-test-react-native.mock'
  );
  const m = createCustomizeReactNativeMock({ includePressable: true });
  return { ...m, ScrollView: m.View, Image: () => null, TextInput: () => null };
});
it('clears saved decorations and preserves merchant content on reset', () => {
  const apply = vi.fn();
  const base = {
    root: {},
    content: [{ type: 'Hero', props: { id: 'original', title: 'Store' } }],
  };
  const config = applyTemplateDesign(base, {
    ...defaults,
    note: 'Old',
    image: 'waves',
    sections: [{ title: 'Sale', body: 'Monday' }],
  });
  render(
    <TemplateDesign
      merchantId="qa"
      config={config}
      apply={apply}
      close={vi.fn()}
    />
  );
  fireEvent.click(screen.getByText('Reset design'));
  fireEvent.click(screen.getByText('Apply to draft'));
  expect(apply.mock.calls[0][0].content).toEqual(base.content);
});
vi.mock('expo-image-picker', () => ({}));
vi.mock('@/lib/api-client', () => ({ apiClient: vi.fn() }));
