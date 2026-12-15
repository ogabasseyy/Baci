import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

const mockWebViewProps: Array<{
  source?: { uri?: string };
  allowsInlineMediaPlayback?: boolean;
  mediaCapturePermissionGrantType?: string;
  onShouldStartLoadWithRequest?: (request: { url: string }) => boolean;
  onMessage?: (event: { nativeEvent: { data: string } }) => void;
}> = [];

jest.mock('@/env', () => ({
  EXPO_PUBLIC_API_URL: 'https://usebaci.com',
}));

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('react-native-webview', () => ({
  WebView: (props: {
    source?: { uri?: string };
    allowsInlineMediaPlayback?: boolean;
    mediaCapturePermissionGrantType?: string;
    onShouldStartLoadWithRequest?: (request: { url: string }) => boolean;
    onMessage?: (event: { nativeEvent: { data: string } }) => void;
  }) => {
    mockWebViewProps.push(props);
    return null;
  },
}));

import {
  AssuranceFlowWebViewModal,
  normalizeAssuranceWebViewUrl,
  shouldAllowAssuranceWebViewNavigation,
} from './AssuranceFlowWebViewModal';
import { buildSdkClaimBridgeUrl } from './assurance-api';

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
    expect(mockWebViewProps[0]?.allowsInlineMediaPlayback).toBe(true);
    expect(mockWebViewProps[0]?.mediaCapturePermissionGrantType).toBe(
      'grantIfSameHostElsePrompt'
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

  it('renders the app SDK claim bridge URL built by buildSdkClaimBridgeUrl and S3 certificate URLs', () => {
    mockWebViewProps.length = 0;
    const bridgeUrl = buildSdkClaimBridgeUrl('signed-claim-token-123');
    expect(bridgeUrl).toBe(
      'https://usebaci.com/insurance/sdk-claim?token=signed-claim-token-123'
    );

    render(
      <AssuranceFlowWebViewModal
        visible
        url={bridgeUrl}
        title="File a Claim"
        onClose={jest.fn()}
      />
    );

    expect(mockWebViewProps[0]?.source?.uri).toBe(bridgeUrl);

    const s3CertUrl =
      'https://s3.eu-west-2.amazonaws.com/covergenius/production/cert-1.pdf';
    expect(normalizeAssuranceWebViewUrl(s3CertUrl)).toBe(s3CertUrl);
  });

  it('refuses unsafe hosts, wrong API paths, and tokenless bridge URLs', () => {
    mockWebViewProps.length = 0;

    expect(
      normalizeAssuranceWebViewUrl('https://evil.example.com/phish')
    ).toBeNull();
    expect(
      normalizeAssuranceWebViewUrl('https://usebaci.com/other')
    ).toBeNull();
    expect(
      normalizeAssuranceWebViewUrl('https://usebaci.com/insurance/sdk-claim')
    ).toBeNull();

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

  it('guards subsequent in-WebView navigations against non-allowlisted URLs', () => {
    mockWebViewProps.length = 0;

    render(
      <AssuranceFlowWebViewModal
        visible
        url="https://claim.mycover.ai/session-1"
        onClose={jest.fn()}
      />
    );

    const guard = mockWebViewProps[0]?.onShouldStartLoadWithRequest;
    expect(guard).toBeDefined();
    expect(guard?.({ url: 'about:blank' })).toBe(true);
    expect(guard?.({ url: 'https://claim.mycover.ai/next-step' })).toBe(true);
    expect(
      guard?.({ url: 'https://usebaci.com/insurance/sdk-claim?token=abc' })
    ).toBe(true);
    expect(guard?.({ url: 'https://evil.example.com/phish' })).toBe(false);
    expect(guard?.({ url: 'javascript:alert(1)' })).toBe(false);
    expect(shouldAllowAssuranceWebViewNavigation('https://usebaci.com/')).toBe(
      false
    );
  });
});
