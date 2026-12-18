import { builderDesignCapabilities as contract } from '@baci/shared/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { StorefrontCanvas } from './StorefrontCanvas';

vi.mock('react-native', async () => {
  const { createCustomizeReactNativeMock } = await import(
    './customize-test-react-native.mock'
  );
  return createCustomizeReactNativeMock({
    includePressable: true,
    includeActivityIndicator: true,
  });
});
const post = vi.hoisted(() => vi.fn());
vi.mock('react-native-webview', async () => {
  const { useImperativeHandle } = await import('react');
  return {
    WebView: ({
      ref,
      onMessage,
      source,
    }: {
      ref: React.Ref<{ postMessage: typeof post }>;
      source: { uri: string };
      onMessage: (e: { nativeEvent: { url: string; data: string } }) => void;
    }) => {
      useImperativeHandle(ref, () => ({ postMessage: post }));
      const send = (data: unknown, url = source.uri) =>
        onMessage({ nativeEvent: { url, data: JSON.stringify(data) } });
      const ready = {
        type: 'baci.builder-preview.ready',
        version: 1,
        capabilityHash: contract.capabilityHash,
        capabilityVersion: contract.capabilityVersion,
      };
      return (
        <>
          <button
            type="button"
            onClick={() => send(ready, 'https://example.invalid')}
          >
            foreign
          </button>
          <button type="button" onClick={() => send(ready)}>
            ready
          </button>
          <button
            type="button"
            onClick={() =>
              send({
                type: 'baci.builder-preview.rendered',
                version: 1,
                revision: 1,
              })
            }
          >
            done
          </button>
          <button type="button" onClick={() => send({})}>
            invalid
          </button>
        </>
      );
    },
  };
});
it('rejects foreign frames and malformed replies and retries the trusted handshake', () => {
  vi.stubGlobal('__DEV__', false);
  try {
    render(
      <StorefrontCanvas
        id="synthetic"
        slug="orbit"
        config={{ root: { title: 'Store' }, content: [] }}
      />
    );
    fireEvent.click(screen.getByText('foreign'));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('invalid'));
    fireEvent.click(screen.getByText(/Tap to retry/));
    fireEvent.click(screen.getByText('ready'));
    expect(post).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText('done'));
    expect(screen.queryByText('loading')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
