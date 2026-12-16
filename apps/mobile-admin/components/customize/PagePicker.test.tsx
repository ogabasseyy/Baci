import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('./StorefrontCanvas', () => ({ canvasOrigin: () => '' }));
vi.mock('react-native', async () => {
  const { createCustomizeReactNativeMock } = await import(
    './customize-test-react-native.mock'
  );
  const m = createCustomizeReactNativeMock({ includePressable: true });
  return {
    ...m,
    ScrollView: m.View,
    Image: () => null,
    ActivityIndicator: () => null,
    TextInput: ({
      value,
      onChangeText,
    }: {
      value: string;
      onChangeText: (v: string) => void;
    }) => (
      <input value={value} onChange={(e) => onChangeText(e.target.value)} />
    ),
  };
});

import { PagePicker } from './PagePicker';

it('blocks reserved routes and opens a valid custom page', () => {
  const select = vi.fn();
  render(<PagePicker custom active="/" pages={['/']} select={select} />);
  fireEvent.click(screen.getByText('+ Page'));
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'checkout' },
  });
  fireEvent.click(screen.getByText('Open'));
  expect(select).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'our-story' },
  });
  fireEvent.click(screen.getByText('Open'));
  expect(select).toHaveBeenCalledWith('/pages/our-story');
});
