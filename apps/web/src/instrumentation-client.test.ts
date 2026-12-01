import { afterEach, describe, expect, it, vi } from 'vitest';
import { config as configureZod } from 'zod';

const mocks = vi.hoisted(() => ({
  capturePostHogPageview: vi.fn(),
  initializeChunkLoadRecovery: vi.fn(),
  initializePostHogBrowser: vi.fn(),
  scheduleIdleBoot: vi.fn((_callback: () => void) => () => undefined),
}));

vi.mock('@/lib/chunk-load-recovery', () => ({
  initializeChunkLoadRecovery: mocks.initializeChunkLoadRecovery,
}));

vi.mock('@/lib/posthog/browser', () => ({
  capturePostHogPageview: mocks.capturePostHogPageview,
  initializePostHogBrowser: mocks.initializePostHogBrowser,
}));

// scheduleIdleBoot is mocked so the test can assert this module NEVER arms a
// module-scope idle boot: PostHogClientBootstrap is the single owner of the
// deferred boot (verified in schedule-idle-boot.test.ts and the component test).
vi.mock('@/lib/posthog/schedule-idle-boot', () => ({
  scheduleIdleBoot: mocks.scheduleIdleBoot,
}));

function importInstrumentationClient() {
  return import('./instrumentation-client');
}

async function flushPostHogMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  vi.unstubAllGlobals();
  configureZod({ jitless: undefined });
});

describe('instrumentation-client', () => {
  it('initializes chunk-load recovery eagerly without arming a module-scope boot', async () => {
    vi.stubGlobal('location', { pathname: '/', href: 'https://usebaci.com/' });

    await importInstrumentationClient();

    expect(mocks.initializeChunkLoadRecovery).toHaveBeenCalledOnce();
    // The double-boot is consolidated onto PostHogClientBootstrap; this module
    // no longer schedules its own idle boot.
    expect(mocks.scheduleIdleBoot).not.toHaveBeenCalled();
    expect(mocks.initializePostHogBrowser).not.toHaveBeenCalled();
    expect(mocks.capturePostHogPageview).not.toHaveBeenCalled();
  });

  it('boots browser PostHog when the exported gate is invoked for an eligible path', async () => {
    vi.stubGlobal('location', { pathname: '/', href: 'https://usebaci.com/' });

    const { initializePostHogInstrumentationIfAllowed } =
      await importInstrumentationClient();
    initializePostHogInstrumentationIfAllowed('/products/macbook-pro');

    await vi.waitFor(() => {
      expect(mocks.initializePostHogBrowser).toHaveBeenCalledOnce();
    });
    expect(mocks.initializePostHogBrowser).toHaveBeenCalledWith(
      expect.objectContaining({ NODE_ENV: expect.any(String) })
    );
    expect(mocks.capturePostHogPageview).toHaveBeenCalledOnce();
  });

  it('captures the landing pageview after init so posthog-js can buffer it', async () => {
    vi.stubGlobal('location', { pathname: '/', href: 'https://usebaci.com/' });

    const { initializePostHogInstrumentationIfAllowed } =
      await importInstrumentationClient();
    initializePostHogInstrumentationIfAllowed('/products/macbook-pro');

    await vi.waitFor(() => {
      expect(mocks.capturePostHogPageview).toHaveBeenCalledOnce();
    });
    const [initOrder] = mocks.initializePostHogBrowser.mock.invocationCallOrder;
    const [captureOrder] =
      mocks.capturePostHogPageview.mock.invocationCallOrder;
    expect(initOrder).toBeLessThan(captureOrder);
  });

  it('is idempotent: a second gate invocation does not re-init', async () => {
    vi.stubGlobal('location', { pathname: '/', href: 'https://usebaci.com/' });

    const { initializePostHogInstrumentationIfAllowed } =
      await importInstrumentationClient();
    initializePostHogInstrumentationIfAllowed('/products/macbook-pro');
    initializePostHogInstrumentationIfAllowed('/products/pixel');

    await vi.waitFor(() => {
      expect(mocks.initializePostHogBrowser).toHaveBeenCalledOnce();
    });
    expect(mocks.capturePostHogPageview).toHaveBeenCalledOnce();
  });

  it('does not initialize without a browser window', async () => {
    vi.stubGlobal('window', undefined);

    const { initializePostHogInstrumentationIfAllowed } =
      await importInstrumentationClient();
    initializePostHogInstrumentationIfAllowed('/products/macbook-pro');
    await flushPostHogMicrotasks();

    expect(mocks.initializePostHogBrowser).not.toHaveBeenCalled();
    expect(mocks.capturePostHogPageview).not.toHaveBeenCalled();
  });

  it('skips PostHog on public blog pages', async () => {
    vi.stubGlobal('location', {
      pathname: '/blog/phone-guide',
      href: 'https://ogabassey.com/blog/phone-guide',
    });

    const { initializePostHogInstrumentationIfAllowed } =
      await importInstrumentationClient();
    initializePostHogInstrumentationIfAllowed('/blog/phone-guide');
    await flushPostHogMicrotasks();

    expect(mocks.initializePostHogBrowser).not.toHaveBeenCalled();
    expect(mocks.capturePostHogPageview).not.toHaveBeenCalled();
  });

  it('configures Zod jitless mode eagerly so object schemas never probe Function("") under CSP', async () => {
    vi.stubGlobal('location', {
      pathname: '/',
      href: 'https://ogabassey.com/',
    });

    await importInstrumentationClient();

    const [
      { z },
      { config: v4Config },
      { config: miniConfig },
      { globalConfig },
    ] = await Promise.all([
      import('zod'),
      import('zod/v4'),
      import('zod/mini'),
      import('zod/v4/core'),
    ]);

    expect(z.config().jitless).toBe(true);
    expect(v4Config().jitless).toBe(true);
    expect(miniConfig().jitless).toBe(true);
    expect(globalConfig.jitless).toBe(true);

    const OriginalFunction = globalThis.Function;
    const functionCalls: unknown[][] = [];
    const FunctionProxy = new Proxy(OriginalFunction, {
      construct(target, argArray, newTarget) {
        functionCalls.push([...argArray]);
        return Reflect.construct(target, argArray, newTarget);
      },
      apply(target, thisArg, argArray) {
        functionCalls.push([...argArray]);
        return Reflect.apply(target, thisArg, argArray);
      },
    });
    vi.stubGlobal('Function', FunctionProxy);

    const schema = z.object({
      name: z.string(),
      price: z.number(),
    });

    expect(
      schema.parse({ name: 'iPhone 17 Pro Max', price: 1_500_000 })
    ).toEqual({
      name: 'iPhone 17 Pro Max',
      price: 1_500_000,
    });
    expect(functionCalls).toEqual([]);
  });

  it('verifies Zod probes Function("") when jitless is not enabled (control)', async () => {
    configureZod({ jitless: undefined });

    const { z } = await import('zod');

    const OriginalFunction = globalThis.Function;
    const functionCalls: unknown[][] = [];
    const FunctionProxy = new Proxy(OriginalFunction, {
      construct(target, argArray, newTarget) {
        functionCalls.push([...argArray]);
        return Reflect.construct(target, argArray, newTarget);
      },
      apply(target, thisArg, argArray) {
        functionCalls.push([...argArray]);
        return Reflect.apply(target, thisArg, argArray);
      },
    });
    vi.stubGlobal('Function', FunctionProxy);

    const schema = z.object({ name: z.string() });
    expect(schema.parse({ name: 'control' })).toEqual({ name: 'control' });
    expect(functionCalls).toContainEqual(['']);
  });
});
