// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import {
  installChunkRecoveryTestHooks,
  NEXT_DEPLOYMENT_ID_GLOBAL,
  stubWindowLocation,
} from './chunk-load-recovery.test-support';

installChunkRecoveryTestHooks();

describe('browser initialization', () => {
  it('initializes browser chunk recovery listeners once', async () => {
    vi.resetModules();
    const addEventListenerSpy = vi
      .spyOn(window, 'addEventListener')
      .mockImplementation(() => undefined);
    const { initializeChunkLoadRecovery } = await import(
      './chunk-load-recovery'
    );

    initializeChunkLoadRecovery();
    initializeChunkLoadRecovery();

    expect(addEventListenerSpy).toHaveBeenCalledTimes(5);
    expect(addEventListenerSpy).toHaveBeenCalledWith(
      'error',
      expect.any(Function),
      { capture: true }
    );
    expect(addEventListenerSpy).toHaveBeenCalledWith(
      'unhandledrejection',
      expect.any(Function),
      { capture: true }
    );
    expect(addEventListenerSpy).toHaveBeenCalledWith(
      'pagehide',
      expect.any(Function)
    );
    expect(addEventListenerSpy).toHaveBeenCalledWith(
      'pageshow',
      expect.any(Function)
    );
    expect(addEventListenerSpy).toHaveBeenCalledWith(
      'beforeunload',
      expect.any(Function)
    );
  });

  it('keys browser recovery with loaded Next assets when no deployment id global remains', async () => {
    vi.resetModules();
    document.head.innerHTML = `
      <script src="/_next/static/chunks/app/checkout-abc123.js"></script>
      <link rel="stylesheet" href="https://cdn.example.com/_next/static/css/layout-def456.css" />
    `;
    stubWindowLocation();
    const addEventListenerSpy = vi
      .spyOn(window, 'addEventListener')
      .mockImplementation(() => undefined);
    const { initializeChunkLoadRecovery } = await import(
      './chunk-load-recovery'
    );

    initializeChunkLoadRecovery();
    const errorListener = addEventListenerSpy.mock.calls.find(
      ([eventName]) => eventName === 'error'
    )?.[1];
    expect(errorListener).toEqual(expect.any(Function));

    (errorListener as EventListener)({
      error: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
      message: 'ChunkLoadError',
    } as unknown as Event);

    expect(
      Object.keys(window.sessionStorage).filter((key) =>
        key.startsWith('baci:chunk-load-recovery:assets-')
      )
    ).toEqual([
      expect.stringMatching(
        /^baci:chunk-load-recovery:assets-[a-z0-9]+:localhost:3000:\/checkout$/
      ),
    ]);
  });

  it('uses a stable dpl query value before asset hashing', async () => {
    vi.resetModules();
    document.head.innerHTML = `
      <script src="/_next/static/chunks/app/layout-abc123.js?dpl=deploy-123"></script>
      <script src="/_next/static/chunks/app/page-def456.js?dpl=deploy-123"></script>
    `;
    stubWindowLocation();
    const addEventListenerSpy = vi
      .spyOn(window, 'addEventListener')
      .mockImplementation(() => undefined);
    const { initializeChunkLoadRecovery } = await import(
      './chunk-load-recovery'
    );

    initializeChunkLoadRecovery();
    const errorListener = addEventListenerSpy.mock.calls.find(
      ([eventName]) => eventName === 'error'
    )?.[1];

    (errorListener as EventListener)({
      error: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
      message: 'ChunkLoadError',
    } as unknown as Event);

    expect(
      window.sessionStorage.getItem(
        'baci:chunk-load-recovery:dpl:deploy-123:localhost:3000:/checkout'
      )
    ).toBe('1');
  });

  it('freezes the loaded-asset fallback at initialization', async () => {
    vi.resetModules();
    document.head.innerHTML = `
      <script src="/_next/static/chunks/app/initial-abc123.js"></script>
    `;
    stubWindowLocation();
    const addEventListenerSpy = vi
      .spyOn(window, 'addEventListener')
      .mockImplementation(() => undefined);
    const { initializeChunkLoadRecovery } = await import(
      './chunk-load-recovery'
    );

    initializeChunkLoadRecovery();
    document.head.insertAdjacentHTML(
      'beforeend',
      '<script src="/_next/static/chunks/app/later-def456.js?dpl=later-deploy"></script>'
    );
    const errorListener = addEventListenerSpy.mock.calls.find(
      ([eventName]) => eventName === 'error'
    )?.[1];

    (errorListener as EventListener)({
      error: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
      message: 'ChunkLoadError',
    } as unknown as Event);

    const keys = Object.keys(window.sessionStorage).filter((key) =>
      key.startsWith('baci:chunk-load-recovery:')
    );
    expect(keys.join(' ')).not.toContain('later-deploy');
    expect(keys).toContainEqual(
      expect.stringMatching(
        /^baci:chunk-load-recovery:assets-[a-z0-9]+:localhost:3000:\/checkout$/
      )
    );
  });

  it('keys browser recovery with Next deployment id after Next removes data-dpl-id', async () => {
    vi.resetModules();
    Object.defineProperty(globalThis, NEXT_DEPLOYMENT_ID_GLOBAL, {
      configurable: true,
      value: 'next-global-deploy',
    });
    stubWindowLocation();
    const addEventListenerSpy = vi
      .spyOn(window, 'addEventListener')
      .mockImplementation(() => undefined);
    const { initializeChunkLoadRecovery } = await import(
      './chunk-load-recovery'
    );

    initializeChunkLoadRecovery();
    const errorListener = addEventListenerSpy.mock.calls.find(
      ([eventName]) => eventName === 'error'
    )?.[1];

    (errorListener as EventListener)({
      error: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
      message: 'ChunkLoadError',
    } as unknown as Event);

    expect(
      window.sessionStorage.getItem(
        'baci:chunk-load-recovery:next-global-deploy:localhost:3000:/checkout'
      )
    ).toBe('1');
  });
});

describe('boundary recovery API', () => {
  it('schedules a reload for boundary-caught chunk errors and reports pending state', async () => {
    vi.resetModules();
    Object.defineProperty(globalThis, NEXT_DEPLOYMENT_ID_GLOBAL, {
      configurable: true,
      value: 'boundary-deploy',
    });
    const reload = stubWindowLocation();
    const { attemptChunkLoadRecoveryFromBoundary, isChunkLoadRecoveryPending } =
      await import('./chunk-load-recovery');
    const error = new Error(
      'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
    );

    expect(isChunkLoadRecoveryPending(error)).toBe(true);
    expect(attemptChunkLoadRecoveryFromBoundary(error)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    expect(isChunkLoadRecoveryPending(error)).toBe(false);
    expect(attemptChunkLoadRecoveryFromBoundary(error)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not engage for non-chunk boundary errors', async () => {
    vi.resetModules();
    const reload = stubWindowLocation();
    const { attemptChunkLoadRecoveryFromBoundary, isChunkLoadRecoveryPending } =
      await import('./chunk-load-recovery');
    const error = new Error('regular render failure');

    expect(isChunkLoadRecoveryPending(error)).toBe(false);
    expect(attemptChunkLoadRecoveryFromBoundary(error)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
