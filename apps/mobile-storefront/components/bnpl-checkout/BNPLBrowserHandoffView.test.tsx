import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type React from 'react';
import Colors from '@/constants/Colors';
import { BNPLBrowserHandoffView } from './BNPLBrowserHandoffView';

jest.mock('expo-router', () => ({
  Stack: {
    Screen: () => null,
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: React.ReactNode }) => children,
}));

describe('BNPLBrowserHandoffView', () => {
  const colors = Colors.light;

  it('renders browser handoff actions and dispatches status check, reopen, and back', () => {
    const onCheckStatus = jest.fn();
    const onReopenBrowser = jest.fn();
    const onBack = jest.fn();

    render(
      <BNPLBrowserHandoffView
        colors={colors}
        gatewayName="Credit Direct"
        isCheckingStatus={false}
        notice={null}
        onBack={onBack}
        onCheckStatus={onCheckStatus}
        onReopenBrowser={onReopenBrowser}
      />
    );

    expect(screen.getByText('Continue in Browser')).toBeTruthy();

    fireEvent.press(
      screen.getByRole('button', { name: 'Check payment status' })
    );
    fireEvent.press(
      screen.getByRole('button', { name: 'Reopen checkout in browser' })
    );
    fireEvent.press(screen.getByRole('button', { name: 'Go back' }));

    expect(onCheckStatus).toHaveBeenCalledTimes(1);
    expect(onReopenBrowser).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('shows checking state and disables duplicate status checks while polling', () => {
    const onCheckStatus = jest.fn();

    render(
      <BNPLBrowserHandoffView
        colors={colors}
        gatewayName="Credit Direct"
        isCheckingStatus={true}
        notice="Payment is still pending confirmation."
        onBack={jest.fn()}
        onCheckStatus={onCheckStatus}
        onReopenBrowser={jest.fn()}
      />
    );

    expect(
      screen.getByText('Payment is still pending confirmation.')
    ).toBeTruthy();
    const button = screen.getByRole('button', {
      name: 'Checking payment status',
    });
    expect(button.props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(button);
    expect(onCheckStatus).not.toHaveBeenCalled();
  });
});
