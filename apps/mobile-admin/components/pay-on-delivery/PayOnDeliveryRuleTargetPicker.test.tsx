// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-haptics', () => ({
  selectionAsync: vi.fn(),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      border: '#ddd',
      card: '#fff',
      primary: '#000',
      text: '#111',
      textSecondary: '#666',
    },
  }),
}));

vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    ActivityIndicator: () => React.createElement('span', null, 'Searching...'),
    Pressable: ({
      children,
      onPress,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
    }) =>
      React.createElement(
        'button',
        { type: 'button', onClick: onPress },
        children
      ),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('span', null, children),
    TextInput: ({
      value,
      onChangeText,
      placeholder,
    }: {
      value?: string;
      onChangeText?: (value: string) => void;
      placeholder?: string;
    }) =>
      React.createElement('input', {
        value: value ?? '',
        placeholder,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
          onChangeText?.(e.target.value),
      }),
    View: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', null, children),
  };
});

import { PayOnDeliveryRuleTargetPicker } from './PayOnDeliveryRuleTargetPicker';

describe('PayOnDeliveryRuleTargetPicker', () => {
  it('renders loading, empty, and selectable option states and forwards search input', () => {
    const onChangeSearch = vi.fn();
    const onSelectTarget = vi.fn();

    const { rerender } = render(
      <PayOnDeliveryRuleTargetPicker
        targetType="brand"
        targetId={null}
        selectedLabel=""
        search=""
        searching={true}
        options={[]}
        onChangeSearch={onChangeSearch}
        onSelectTarget={onSelectTarget}
      />
    );

    expect(screen.getByText('Searching...')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search brands...'), {
      target: { value: 'Tec' },
    });
    expect(onChangeSearch).toHaveBeenCalledWith('Tec');

    rerender(
      <PayOnDeliveryRuleTargetPicker
        targetType="brand"
        targetId={null}
        selectedLabel=""
        search="NoMatch"
        searching={false}
        options={[]}
        onChangeSearch={onChangeSearch}
        onSelectTarget={onSelectTarget}
      />
    );
    expect(
      screen.getByText(/No matching active brands found/i)
    ).toBeInTheDocument();

    const option = {
      id: 'brand-1',
      label: 'Tecno',
      subtitle: 'Phones',
      isActive: true,
    };
    rerender(
      <PayOnDeliveryRuleTargetPicker
        targetType="brand"
        targetId="brand-1"
        selectedLabel="Tecno"
        search="Tec"
        searching={false}
        options={[option]}
        onChangeSearch={onChangeSearch}
        onSelectTarget={onSelectTarget}
      />
    );
    expect(screen.getByText('Choose brand (Tecno)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Tecno/i }));
    expect(onSelectTarget).toHaveBeenCalledWith(option);
  });
});
