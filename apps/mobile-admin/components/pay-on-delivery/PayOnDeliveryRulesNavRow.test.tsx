// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-vector-icons/ionicons', () => ({
  default: () => null,
}));

vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    Pressable: ({
      children,
      onPress,
      accessibilityLabel,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
      accessibilityLabel?: string;
    }) =>
      React.createElement(
        'button',
        { type: 'button', onClick: onPress, 'aria-label': accessibilityLabel },
        children
      ),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('span', null, children),
    View: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', null, children),
  };
});

import { PayOnDeliveryRulesNavRow } from './PayOnDeliveryRulesNavRow';

describe('PayOnDeliveryRulesNavRow', () => {
  it('renders title and subtitle and invokes onPress when tapped', () => {
    const onPress = vi.fn();
    render(
      <PayOnDeliveryRulesNavRow
        colors={{
          card: '#fff',
          border: '#ddd',
          text: '#111',
          textSecondary: '#666',
        }}
        onPress={onPress}
      />
    );

    expect(
      screen.getByText('Manage Pay on Delivery Rules')
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Configure product, brand, category/i)
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Manage Pay on Delivery Rules' })
    );
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
