// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { createChunkLoadRecoveryHandlers } from './chunk-load-recovery';
import {
  createRuntime,
  installChunkRecoveryTestHooks,
} from './chunk-load-recovery.test-support';

installChunkRecoveryTestHooks();

describe('chunk-load recovery', () => {
  it('reloads once for ChunkLoadError promise rejections', () => {
    const { runtime } = createRuntime();
    const handlers = createChunkLoadRecoveryHandlers(runtime);

    handlers.handleUnhandledRejection({
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
    });
    handlers.handleUnhandledRejection({
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
    });

    expect(runtime.reload).toHaveBeenCalledTimes(1);
  });

  it('reloads for named chunk loading failures', () => {
    const { runtime } = createRuntime();
    const handlers = createChunkLoadRecoveryHandlers(runtime);

    handlers.handleUnhandledRejection({
      reason: new Error('Loading chunk app/layout failed.'),
    });

    expect(runtime.reload).toHaveBeenCalledTimes(1);
  });

  it('recovers from chunk load errors without suppressing analytics visibility', () => {
    const { runtime } = createRuntime();
    const handlers = createChunkLoadRecoveryHandlers(runtime);

    handlers.handleWindowError({
      error: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
      message: 'ChunkLoadError',
    });

    expect(runtime.reload).toHaveBeenCalledOnce();
  });

  it('does not reload for unrelated runtime errors', () => {
    const { runtime } = createRuntime();
    const handlers = createChunkLoadRecoveryHandlers(runtime);

    handlers.handleWindowError({
      error: new Error('maximumFractionDigits value is out of range'),
      message: 'maximumFractionDigits value is out of range',
    });

    expect(runtime.reload).not.toHaveBeenCalled();
    expect(runtime.sendTelemetry).not.toHaveBeenCalled();
  });

  it('reloads for resource error events on Next assets', () => {
    const { runtime } = createRuntime();
    const handlers = createChunkLoadRecoveryHandlers(runtime);
    const script = document.createElement('script');
    script.src = '/_next/static/chunks/page-abc.js?dpl=deploy-old';

    handlers.handleWindowError({
      error: undefined,
      message: undefined as unknown as string,
      target: script,
    });

    expect(runtime.reload).toHaveBeenCalledOnce();
    expect(runtime.sendTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'reload',
        failedAssetDeploymentId: 'deploy-old',
        triggerSource: 'resource-error',
      })
    );
  });

  it('ignores resource error events on third-party assets', () => {
    const { runtime } = createRuntime();
    const handlers = createChunkLoadRecoveryHandlers(runtime);
    const script = document.createElement('script');
    script.src = 'https://cdn.example.com/widget.js';

    handlers.handleWindowError({
      error: undefined,
      message: undefined as unknown as string,
      target: script,
    });

    expect(runtime.reload).not.toHaveBeenCalled();
  });

  it('emits telemetry for reloads and declined recoveries after the pending reload window', () => {
    let nowMs = 1_000_000;
    const { runtime } = createRuntime({ getNow: () => nowMs });
    const handlers = createChunkLoadRecoveryHandlers(runtime);
    const rejection = {
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js?dpl=deploy-1'
      ),
    };

    handlers.handleUnhandledRejection(rejection);
    nowMs += 11_000;
    handlers.handleUnhandledRejection(rejection);

    expect(runtime.sendTelemetry).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        action: 'reload',
        failedAssetDeploymentId: 'deploy-1',
        pageDeploymentId: 'deploy-1',
        pathname: '/checkout',
        triggerSource: 'unhandled-rejection',
      })
    );
    expect(runtime.sendTelemetry).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ action: 'skipped-already-attempted' })
    );
    expect(runtime.reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload while offline', () => {
    const { runtime } = createRuntime({ isOffline: () => true });
    const handlers = createChunkLoadRecoveryHandlers(runtime);

    handlers.handleUnhandledRejection({
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
    });

    expect(runtime.reload).not.toHaveBeenCalled();
    expect(runtime.sendTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'skipped-offline' })
    );
  });

  it('recovers once via window.name when sessionStorage is unavailable', () => {
    let windowName = '';
    const reload = vi.fn();
    const handlers = createChunkLoadRecoveryHandlers({
      getDeploymentId: () => 'deploy-1',
      getPathname: () => '/checkout',
      getSessionStorage: () => {
        throw new Error('storage unavailable');
      },
      getWindowName: () => windowName,
      reload,
      setWindowName: (value) => {
        windowName = value;
      },
    });

    handlers.handleUnhandledRejection({
      reason: 'Failed to load chunk /_next/static/chunks/app.js',
    });
    handlers.handleUnhandledRejection({
      reason: 'Failed to load chunk /_next/static/chunks/app.js',
    });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload when no loop guard can persist', () => {
    const reload = vi.fn();
    const handlers = createChunkLoadRecoveryHandlers({
      getDeploymentId: () => 'deploy-1',
      getPathname: () => '/checkout',
      getSessionStorage: () => {
        throw new Error('storage unavailable');
      },
      reload,
    });

    handlers.handleUnhandledRejection({
      reason: 'Failed to load chunk /_next/static/chunks/app.js',
    });
    handlers.handleUnhandledRejection({
      reason: 'Failed to load chunk /_next/static/chunks/app.js',
    });

    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads once for a stale chunk from a previous deployment id', () => {
    const { runtime } = createRuntime();
    const handlers = createChunkLoadRecoveryHandlers(runtime);

    handlers.handleUnhandledRejection({
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/old-page.js?dpl=deploy-previous from module 7'
      ),
    });

    expect(runtime.reload).toHaveBeenCalledTimes(1);
    expect(runtime.sendTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'reload',
        failedAssetDeploymentId: 'deploy-previous',
        pageDeploymentId: 'deploy-1',
      })
    );
  });
});
