import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

const mockWebViewProps: Array<{
  source?: { uri?: string };
  onMessage?: (event: { nativeEvent: { data: string } }) => void;
}> = [];

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('react-native-webview', () => ({
  WebView: (props: {
    source?: { uri?: string };
    onMessage?: (event: { nativeEvent: { data: string } }) => void;
  }) => {
    mockWebViewProps.push(props);
    return null;
  },
}));

import { AssuranceFlowWebViewModal } from './AssuranceFlowWebViewModal';

describe('AssuranceFlowWebViewModal', () => {
  it('renders safe HTTPS MyCover URLs and wires close + claim_completed callbacks', () => {
    mockWebViewProps.length = 0;
    const onClose = jest.fn();
    const onCompleted = jest.fn();

    render(
      <AssuranceFlowWebViewModal
        visible
        url="https://claim.mycover.ai/session-1"
        title="File a Claim"
        onClose={onClose}
        onCompleted={onCompleted}
      />
    );

    expect(screen.getByText('File a Claim')).toBeTruthy();
    expect(mockWebViewProps[0]?.source?.uri).toBe(
      'https://claim.mycover.ai/session-1'
    );

    mockWebViewProps[0]?.onMessage?.({
      nativeEvent: { data: JSON.stringify({ type: 'claim_completed' }) },
    });
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.press(
      screen.getByRole('button', { name: 'Close insurance window' })
    );
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('refuses unsafe non-HTTPS / untrusted URLs', () => {
    mockWebViewProps.length = 0;

    render(
      <AssuranceFlowWebViewModal
        visible
        url="https://evil.example.com/phish"
        onClose={jest.fn()}
      />
    );

    expect(mockWebViewProps).toHaveLength(0);
    expect(screen.queryByText('Ogabassey Assurance')).toBeNull();
  });
});
