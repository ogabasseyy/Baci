// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  copyDomainValueToClipboard: vi.fn(),
}));

vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    ActivityIndicator: () => React.createElement('span', null, 'refreshing'),
    Pressable: ({
      children,
      disabled,
      onPress,
    }: {
      children?: React.ReactNode;
      disabled?: boolean;
      onPress?: () => void;
    }) =>
      React.createElement(
        'button',
        { disabled, onClick: () => !disabled && onPress?.() },
        children
      ),
    ScrollView: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', null, children),
    StyleSheet: {
      create: (styles: Record<string, unknown>) => styles,
    },
    Text: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('span', null, children),
    View: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', null, children),
  };
});

vi.mock('@react-native-vector-icons/ionicons', () => ({
  default: () => null,
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      background: '#020617',
      border: '#334155',
      card: '#111827',
      primary: '#3b82f6',
      success: '#16a34a',
      text: '#f8fafc',
      textOnPrimary: '#ffffff',
      textSecondary: '#94a3b8',
    },
    shadows: { sm: {} },
  }),
}));

vi.mock('@/components/domains/domain-connect-api', () => ({
  copyDomainValueToClipboard: (...args: unknown[]) =>
    mocks.copyDomainValueToClipboard(...args),
}));

import { DomainVerificationStep } from './DomainVerificationStep';

describe('DomainVerificationStep', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders single and multiple DNS records, copies record values, and triggers refresh/done callbacks', () => {
    const onDone = vi.fn();
    const onRefreshRecords = vi.fn();

    const { rerender } = render(
      <DomainVerificationStep
        isRefreshingRecords={false}
        onDone={onDone}
        onRefreshRecords={onRefreshRecords}
        verificationInfo={{
          domain: 'shop.example.com',
          records: [
            {
              name: 'shop.example.com',
              type: 'CNAME',
              value: 'customers.usebaci.com',
            },
          ],
        }}
      />
    );

    expect(screen.getByText(/following DNS record to your DNS/i)).toBeTruthy();
    fireEvent.click(screen.getByText('customers.usebaci.com'));
    expect(mocks.copyDomainValueToClipboard).toHaveBeenCalledWith(
      'customers.usebaci.com'
    );

    fireEvent.click(screen.getByText('Refresh DNS Records'));
    expect(onRefreshRecords).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("I've Added the Record"));
    expect(onDone).toHaveBeenCalledTimes(1);

    rerender(
      <DomainVerificationStep
        isRefreshingRecords={false}
        onDone={onDone}
        onRefreshRecords={onRefreshRecords}
        verificationInfo={{
          domain: 'shop.example.com',
          records: [
            {
              name: 'shop.example.com',
              type: 'CNAME',
              value: 'customers.usebaci.com',
            },
            {
              name: '_cf-custom-hostname.shop.example.com',
              type: 'TXT',
              value: 'cf-token-1',
            },
          ],
        }}
      />
    );
    expect(screen.getByText(/following DNS records to your DNS/i)).toBeTruthy();
    expect(screen.getByText('cf-token-1')).toBeTruthy();
  });

  it('disables the refresh button and displays a loading indicator while refreshing', () => {
    const onRefreshRecords = vi.fn();

    render(
      <DomainVerificationStep
        isRefreshingRecords
        onDone={vi.fn()}
        onRefreshRecords={onRefreshRecords}
        verificationInfo={{
          domain: 'shop.example.com',
          records: [
            {
              name: 'shop.example.com',
              type: 'CNAME',
              value: 'customers.usebaci.com',
            },
          ],
        }}
      />
    );

    const indicator = screen.getByText('refreshing');
    const button = indicator.closest('button') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onRefreshRecords).not.toHaveBeenCalled();
  });
});
