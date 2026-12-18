import { expect, it, jest } from '@jest/globals';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type React from 'react';

export function registerRootLayoutNavStartupTests(input: {
  RootLayoutNav: React.ComponentType<{
    persistenceEnabled?: boolean;
    onFirstLayout?: () => void;
  }>;
}) {
  const { RootLayoutNav } = input;

  it('reports a layout from the app shell after router readiness', async () => {
    const onFirstLayout = jest.fn();
    const view = render(<RootLayoutNav onFirstLayout={onFirstLayout} />);
    fireEvent(view.getByTestId('root-app-shell'), 'layout');
    await waitFor(() => expect(onFirstLayout).toHaveBeenCalledTimes(1));
  });

  it('mounts update prompts and non-critical overlays only after the native splash handoff', () => {
    const view = render(<RootLayoutNav persistenceEnabled={false} />);
    expect(screen.queryByText('update-controller')).toBeNull();
    expect(screen.queryByText('cart-pairing-panel')).toBeNull();
    expect(screen.queryByText(/^chat-widget:/)).toBeNull();
    expect(screen.queryByText('negotiation-modal')).toBeNull();
    expect(screen.queryByText('drawer-menu')).toBeNull();

    view.rerender(<RootLayoutNav persistenceEnabled />);
    expect(screen.getByText('update-controller')).toBeTruthy();
    expect(screen.getByText('cart-pairing-panel')).toBeTruthy();
    expect(screen.getByText(/^chat-widget:/)).toBeTruthy();
    expect(screen.getByText('negotiation-modal')).toBeTruthy();
    expect(screen.getByText('drawer-menu')).toBeTruthy();
  });

  it('pauses underlying motion until the native splash handoff', () => {
    const view = render(<RootLayoutNav persistenceEnabled={false} />);
    expect(screen.getByText('startup-motion:off')).toBeTruthy();

    view.rerender(<RootLayoutNav persistenceEnabled />);
    expect(screen.getByText('startup-motion:on')).toBeTruthy();
  });
}
