// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BnplErrorView } from './BnplErrorView';

interface TestReactNativeWebViewWindow extends Window {
  ReactNativeWebView?: {
    postMessage: (message: string) => void;
  };
}

describe('BnplErrorView', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, 'ReactNativeWebView');
  });

  it('renders Try Again and Return to Home without Continue in Browser by default', () => {
    const onTryAgain = vi.fn();
    const onReturnHome = vi.fn();

    render(
      <BnplErrorView
        errorMessage="Failed to load Credit Direct script"
        gateway="credit_direct"
        orderId="order-1"
        onReturnHome={onReturnHome}
        onTryAgain={onTryAgain}
      />
    );

    expect(
      screen.getByRole('heading', { name: 'Something went wrong' })
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Failed to load Credit Direct script'
    );
    expect(
      screen.queryByRole('button', { name: 'Continue in Browser' })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    fireEvent.click(screen.getByRole('button', { name: 'Return to Home' }));

    expect(onTryAgain).toHaveBeenCalledTimes(1);
    expect(onReturnHome).toHaveBeenCalledTimes(1);
  });

  it('posts allowlisted native bridge message when Credit Direct fails with script_load_failed in native WebView', () => {
    const postMessage = vi.fn();
    (window as TestReactNativeWebViewWindow).ReactNativeWebView = {
      postMessage,
    };

    render(
      <BnplErrorView
        errorMessage="Failed to load Credit Direct script"
        gateway="credit_direct"
        orderId="order-1"
        onReturnHome={vi.fn()}
        onTryAgain={vi.fn()}
      />
    );

    const continueButton = screen.getByRole('button', {
      name: 'Continue in Browser',
    });
    expect(continueButton).toBeInTheDocument();
    fireEvent.click(continueButton);

    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({
        gateway: 'credit_direct',
        orderId: 'order-1',
        type: 'bnpl_open_external_browser',
      })
    );
  });

  it('hides Continue in Browser in native WebView for non-script-load errors', () => {
    (window as TestReactNativeWebViewWindow).ReactNativeWebView = {
      postMessage: vi.fn(),
    };

    render(
      <BnplErrorView
        errorMessage="Failed to initialize Credit Direct"
        gateway="credit_direct"
        orderId="order-1"
        onReturnHome={vi.fn()}
        onTryAgain={vi.fn()}
      />
    );

    expect(
      screen.queryByRole('button', { name: 'Continue in Browser' })
    ).not.toBeInTheDocument();
  });

  it('offers Continue in Browser in native WebView when Credit Direct script loading times out', () => {
    const postMessage = vi.fn();
    (window as TestReactNativeWebViewWindow).ReactNativeWebView = {
      postMessage,
    };

    render(
      <BnplErrorView
        errorMessage="Timed out loading Credit Direct script"
        gateway="credit_direct"
        orderId="order-1"
        onReturnHome={vi.fn()}
        onTryAgain={vi.fn()}
      />
    );

    const continueButton = screen.getByRole('button', {
      name: 'Continue in Browser',
    });
    expect(continueButton).toBeInTheDocument();
    fireEvent.click(continueButton);

    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({
        gateway: 'credit_direct',
        orderId: 'order-1',
        type: 'bnpl_open_external_browser',
      })
    );
  });
});
