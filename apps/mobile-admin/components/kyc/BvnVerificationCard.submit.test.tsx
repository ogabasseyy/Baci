import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type MutationOptions = {
  mutationFn: (vars?: unknown) => Promise<{
    verified: boolean;
    mismatchFields?: string[];
  }>;
  onError: (error: unknown) => void;
  onSuccess: (
    data: {
      verified: boolean;
      mismatchFields?: string[];
    },
    variables?: unknown
  ) => Promise<void>;
};

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  apiClient: vi.fn(),
  showBvnVerificationError: vi.fn(),
}));
vi.mock('@tanstack/react-query', () => ({
  useMutation: (options: MutationOptions) => ({
    isPending: false,
    mutate: async (vars?: unknown) => {
      try {
        const data = await options.mutationFn(vars);
        await options.onSuccess(data, vars);
      } catch (error) {
        options.onError(error);
      }
    },
  }),
}));
vi.mock('@/lib/api-client', () => ({ apiClient: mocks.apiClient }));
vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: {}, shadows: {} }),
}));
vi.mock('@react-native-vector-icons/ionicons', () => ({ default: () => null }));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  return {
    ActivityIndicator: () => null,
    Alert: { alert: mocks.alert },
    Pressable: ({
      accessibilityLabel,
      children,
      disabled,
      onPress,
    }: {
      accessibilityLabel?: string;
      children?: ReactNode;
      disabled?: boolean;
      onPress?: () => void;
    }) =>
      createElement(
        'button',
        { 'aria-label': accessibilityLabel, disabled, onClick: onPress },
        children
      ),
    Text: ({ children }: { children?: ReactNode }) =>
      createElement('span', null, children),
    TextInput: ({
      accessibilityLabel,
      onChangeText,
      value,
    }: {
      accessibilityLabel?: string;
      onChangeText?: (value: string) => void;
      value?: string;
    }) =>
      createElement('input', {
        'aria-label': accessibilityLabel,
        value: value ?? '',
        onChange: (e: { target: { value: string } }) =>
          onChangeText?.(e.target.value),
      }),
    View: ({ children }: { children?: ReactNode }) =>
      createElement('div', null, children),
    StyleSheet: { create: (value: unknown) => value },
  };
});
vi.mock('./BvnMobileNumberField', () => ({ default: () => null }));
vi.mock('./DateOfBirthPicker', () => ({ default: () => null }));
vi.mock('./VerificationStatusBadge', () => ({ default: () => null }));
vi.mock('./bvn-verification-alerts', () => ({
  showBvnVerificationError: mocks.showBvnVerificationError,
}));

import BvnVerificationCard from './BvnVerificationCard';

describe('BvnVerificationCard submission and retry guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('submits optional middleName and blocks identical resubmission until edited', async () => {
    mocks.apiClient.mockResolvedValue({
      verified: false,
      mismatchFields: ['name'],
    });
    render(
      <BvnVerificationCard
        dateOfBirth="2000-01-01"
        firstName="John"
        lastName="Doe"
        merchantId="merchant-1"
        mobileNo="08012345678"
        onMobileNumberChange={vi.fn()}
        onVerified={vi.fn()}
        verified={false}
      />
    );

    fireEvent.change(screen.getByLabelText('BVN input'), {
      target: { value: '12345678901' },
    });
    fireEvent.change(screen.getByLabelText('Middle name input'), {
      target: { value: 'Emeka' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify BVN' }));

    await waitFor(() => expect(mocks.apiClient).toHaveBeenCalledTimes(1));
    expect(mocks.apiClient).toHaveBeenCalledWith(
      '/api/merchant/verify-bvn',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"middleName":"Emeka"'),
      })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Verify BVN' }));
    expect(mocks.apiClient).toHaveBeenCalledTimes(1);
    expect(mocks.alert).toHaveBeenLastCalledWith(
      'No Changes Made',
      'Please update the mismatched details before trying again.'
    );

    fireEvent.change(screen.getByLabelText('Middle name input'), {
      target: { value: 'Chinedu' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify BVN' }));

    await waitFor(() => expect(mocks.apiClient).toHaveBeenCalledTimes(2));
  });
});
