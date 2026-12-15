import mycoverai from '@mycoverai/mca-javascript-sdk';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SdkClaimClient } from './sdk-claim-client';

vi.mock('@mycoverai/mca-javascript-sdk', () => ({
  default: vi.fn(),
}));

describe('SdkClaimClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders unavailable message and skips SDK launch when config is missing', () => {
    render(
      <SdkClaimClient
        publicKey={null}
        productId={null}
        policyNumber="MC-1"
        email="ada@example.com"
      />
    );

    expect(screen.getByText('Claim Window Unavailable')).toBeInTheDocument();
    expect(vi.mocked(mycoverai)).not.toHaveBeenCalled();
  });

  it('scrubs token query param, auto-launches SDK, and relays claim/close messages to ReactNativeWebView', () => {
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState');
    window.history.replaceState(
      null,
      '',
      '/insurance/sdk-claim?token=secret-jwt'
    );

    const postMessage = vi.fn();
    (
      window as unknown as {
        ReactNativeWebView?: { postMessage: (msg: string) => void };
      }
    ).ReactNativeWebView = { postMessage };

    render(
      <SdkClaimClient
        publicKey="pk_live_1"
        productId="prod_1"
        policyNumber="MC-77"
        email="ada@example.com"
      />
    );

    expect(replaceStateSpy).toHaveBeenCalledWith(
      null,
      '',
      '/insurance/sdk-claim'
    );
    expect(vi.mocked(mycoverai)).toHaveBeenCalledTimes(1);

    const sdkConfig = vi.mocked(mycoverai).mock.calls[0][0] as {
      callback?: () => void;
    };
    sdkConfig.callback?.();
    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({ type: 'claim_completed', policyNumber: 'MC-77' })
    );

    fireEvent.click(screen.getByRole('button', { name: /reopen claim form/i }));
    expect(vi.mocked(mycoverai)).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: /^close$/i }));
    expect(postMessage).toHaveBeenCalledWith(JSON.stringify({ type: 'close' }));
  });
});
