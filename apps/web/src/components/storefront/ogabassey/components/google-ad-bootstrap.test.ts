import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const GPT_SCRIPT_SRC = 'https://securepubads.g.doubleclick.net/tag/js/gpt.js';

async function loadBootstrap() {
  vi.resetModules();
  const lifecycle = await import('./gpt-page-lifecycle');
  const bootstrap = await import('./google-ad-bootstrap');
  const schedule = await import('./schedule-gpt-load');
  return { ...bootstrap, ...lifecycle, ...schedule };
}

function setDocumentPrerendering(value: boolean): void {
  Object.defineProperty(document, 'prerendering', {
    configurable: true,
    value,
  });
}

function setupMockGptRuntime() {
  const pubAdsService = {
    collapseEmptyDivs: vi.fn(),
    enableSingleRequest: vi.fn(),
    setTargeting: vi.fn(),
  };
  const setConfig = vi.fn();
  const enableServices = vi.fn();

  window.googletag = {
    cmd: {
      push: (callback: () => void) => {
        callback();
        return 1;
      },
    },
    enableServices,
    pubads: vi.fn(() => pubAdsService),
    setConfig,
  } as unknown as typeof window.googletag;

  return { enableServices, pubAdsService, setConfig };
}

describe('google-ad-bootstrap', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    window.dataLayer = [];
    Reflect.deleteProperty(window, 'gtag');
    Reflect.deleteProperty(document, 'prerendering');
    document.head.replaceChildren();
    delete (window as { googletag?: typeof window.googletag }).googletag;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, 'prerendering');
  });

  it('defers gpt.js injection until post-load idle fallback when no interaction occurs', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const { DEFAULT_GPT_IDLE_DELAY_MS, ensureGoogleAdManagerBoot } =
      await loadBootstrap();

    void ensureGoogleAdManagerBoot();

    vi.advanceTimersByTime(10_000);
    expect(
      document.head.querySelector(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).toBeNull();

    window.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(DEFAULT_GPT_IDLE_DELAY_MS - 1);
    expect(
      document.head.querySelector(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).toBeNull();

    vi.advanceTimersByTime(1);
    expect(
      document.head.querySelector(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).not.toBeNull();
  });

  it('injects gpt.js immediately on first user interaction and only once across concurrent callers', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const { enableServices, setConfig } = setupMockGptRuntime();
    const { DEFAULT_GPT_IDLE_DELAY_MS, ensureGoogleAdManagerBoot } =
      await loadBootstrap();

    const firstBoot = ensureGoogleAdManagerBoot();
    const secondBoot = ensureGoogleAdManagerBoot();
    expect(
      document.head.querySelectorAll(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).toHaveLength(0);

    window.dispatchEvent(new Event('pointerdown'));
    const scripts = document.head.querySelectorAll<HTMLScriptElement>(
      `script[src="${GPT_SCRIPT_SRC}"]`
    );
    expect(scripts).toHaveLength(1);

    scripts[0]?.dispatchEvent(new Event('load'));
    await Promise.all([firstBoot, secondBoot]);

    expect(enableServices).toHaveBeenCalledOnce();
    expect(setConfig).toHaveBeenCalledWith({
      collapseDiv: 'ON_NO_FILL',
      singleRequest: true,
    });

    window.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(DEFAULT_GPT_IDLE_DELAY_MS + 5_000);
    expect(
      document.head.querySelectorAll(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).toHaveLength(1);
  });

  it('injects gpt.js immediately when prior page interaction was already recorded', async () => {
    const { ensureGoogleAdManagerBoot, observeGptPageLifecycle } =
      await loadBootstrap();

    const stop = observeGptPageLifecycle();
    window.dispatchEvent(new Event('scroll'));

    void ensureGoogleAdManagerBoot();
    expect(
      document.head.querySelectorAll(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).toHaveLength(1);

    stop();
  });

  it('does not inject gpt.js while document.prerendering is true', async () => {
    setDocumentPrerendering(true);
    const { DEFAULT_GPT_IDLE_DELAY_MS, ensureGoogleAdManagerBoot } =
      await loadBootstrap();

    void ensureGoogleAdManagerBoot();
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(DEFAULT_GPT_IDLE_DELAY_MS + 5_000);
    expect(
      document.head.querySelector(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).toBeNull();

    setDocumentPrerendering(false);
    document.dispatchEvent(new Event('prerenderingchange'));
    vi.advanceTimersByTime(DEFAULT_GPT_IDLE_DELAY_MS);
    expect(
      document.head.querySelector(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).not.toBeNull();
  });

  it('cancels the pending schedule when all signalled waiters abort before injection and retries cleanly', async () => {
    const { DEFAULT_GPT_IDLE_DELAY_MS, ensureGoogleAdManagerBoot } =
      await loadBootstrap();

    const firstController = new AbortController();
    const secondController = new AbortController();
    const firstBoot = ensureGoogleAdManagerBoot({
      signal: firstController.signal,
    });
    const secondBoot = ensureGoogleAdManagerBoot({
      signal: secondController.signal,
    });

    firstController.abort();
    await expect(firstBoot).rejects.toThrow('Aborted');

    secondController.abort();
    await expect(secondBoot).rejects.toThrow('Aborted');

    vi.advanceTimersByTime(DEFAULT_GPT_IDLE_DELAY_MS + 5_000);
    expect(
      document.head.querySelector(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).toBeNull();

    void ensureGoogleAdManagerBoot();
    window.dispatchEvent(new Event('keydown'));
    expect(
      document.head.querySelector(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).not.toBeNull();
  });

  it('removes a failed gpt.js script and resets state so a subsequent boot can retry', async () => {
    const { ensureGoogleAdManagerBoot } = await loadBootstrap();

    const firstBoot = ensureGoogleAdManagerBoot();
    window.dispatchEvent(new Event('pointerdown'));

    const failedScript = document.head.querySelector<HTMLScriptElement>(
      `script[src="${GPT_SCRIPT_SRC}"]`
    );
    expect(failedScript).not.toBeNull();
    failedScript?.dispatchEvent(new Event('error'));

    await expect(firstBoot).rejects.toThrow(
      'Failed to load Google Publisher Tag'
    );
    expect(
      document.head.querySelector(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).toBeNull();

    setupMockGptRuntime();
    const retryBoot = ensureGoogleAdManagerBoot();
    window.dispatchEvent(new Event('pointerdown'));
    const retryScript = document.head.querySelector<HTMLScriptElement>(
      `script[src="${GPT_SCRIPT_SRC}"]`
    );
    expect(retryScript).not.toBeNull();
    retryScript?.dispatchEvent(new Event('load'));

    await expect(retryBoot).resolves.toBeUndefined();
  });

  it('rejects immediately when given an already-aborted signal without injecting gpt.js', async () => {
    const { ensureGoogleAdManagerBoot } = await loadBootstrap();
    const controller = new AbortController();
    controller.abort();

    await expect(
      ensureGoogleAdManagerBoot({ signal: controller.signal })
    ).rejects.toThrow('Aborted');
    expect(
      document.head.querySelector(`script[src="${GPT_SCRIPT_SRC}"]`)
    ).toBeNull();
  });

  it('clears the resolved boot attempt so subsequent checks do not retain a stale attempt', async () => {
    setupMockGptRuntime();
    const { ensureGoogleAdManagerBoot } = await loadBootstrap();

    const firstBoot = ensureGoogleAdManagerBoot();
    window.dispatchEvent(new Event('pointerdown'));
    const script = document.head.querySelector<HTMLScriptElement>(
      `script[src="${GPT_SCRIPT_SRC}"]`
    );
    script?.dispatchEvent(new Event('load'));
    await expect(firstBoot).resolves.toBeUndefined();

    // Remove the script and googletag.pubads to verify activeAttempt was cleared
    // on resolution rather than returning the cached resolved promise.
    script?.remove();
    delete (window.googletag as { pubads?: unknown }).pubads;

    const controller = new AbortController();
    const nextBoot = ensureGoogleAdManagerBoot({ signal: controller.signal });
    controller.abort();
    await expect(nextBoot).rejects.toThrow('Aborted');
  });

  it('returns resolved promise in SSR without window or document', async () => {
    vi.stubGlobal('window', undefined);
    const { ensureGoogleAdManagerBoot } = await loadBootstrap();

    await expect(ensureGoogleAdManagerBoot()).resolves.toBeUndefined();
  });
});
