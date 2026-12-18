import type React from 'react';
import { vi } from 'vitest';
import type { ThemeColors } from '@/constants/theme';
import type { OrderDetailsItem } from './order-details.types';

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  pressable: vi.fn(),
  safeImage: vi.fn(),
  setStringAsync: vi.fn(),
  view: vi.fn(),
}));

vi.mock('expo-clipboard', () => ({
  setStringAsync: mocks.setStringAsync,
}));

vi.mock('@/components/ui/SafeImage', async () => {
  const { Text } = await import('react-native');

  return {
    __esModule: true,
    default: (props: unknown) => {
      mocks.safeImage(props);
      return <Text>product-image</Text>;
    },
  };
});

vi.mock('@react-native-vector-icons/ionicons', () => ({
  Ionicons: ({ name }: { name: string }) => <span>{name}</span>,

  default: ({ name }: { name: string }) => <span>{name}</span>,
  __esModule: true,
}));

vi.mock('react-native', async () => {
  const React = await import('react');

  return {
    Alert: { alert: mocks.alert },
    StatusBar: () => null,
    Pressable: (props: {
      accessibilityHint?: string;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      children?: React.ReactNode;
      hitSlop?: number;
      onPress?: (event?: { stopPropagation?: () => void }) => void;
    }) => {
      const { children, onPress, ...rest } = props;
      mocks.pressable(rest);
      return React.createElement(
        'button',
        {
          onClick: (event) => onPress?.(event),
          type: 'button',
          ...(props.accessibilityLabel
            ? { 'aria-label': props.accessibilityLabel }
            : {}),
        },
        children
      );
    },
    StyleSheet: {
      create: (styles: Record<string, unknown>) => styles,
    },
    Text: ({
      children,
      numberOfLines: _numberOfLines,
    }: {
      children?: React.ReactNode;
      numberOfLines?: number;
    }) => React.createElement('span', null, children),
    View: ({
      children,
      ...rest
    }: {
      children?: React.ReactNode;
      style?: unknown;
    }) => {
      mocks.view(rest);
      return React.createElement('div', null, children);
    },
  };
});

export const colors = {
  backgroundLight: '#f8fafc',
  border: '#e2e8f0',
  card: '#ffffff',
  primary: '#2563eb',
  text: '#0f172a',
  textMuted: '#94a3b8',
  textSecondary: '#64748b',
} as ThemeColors;

export const items: OrderDetailsItem[] = [
  {
    condition: 'open_box',
    id: 'item-1',
    image_url: 'https://example.com/phone.jpg',
    name: 'iPhone 15 Pro',
    price: 250000,
    product_id: 'product-1234567890',
    quantity: 2,
    variant_name: 'Black / 256GB',
  },
  {
    id: 'item-2',
    name: 'AirPods Pro',
    price: 95000,
    product_id: null,
    quantity: 1,
  },
];

export { mocks };
