import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { isWebMock } = vi.hoisted(() => ({
  isWebMock: vi.fn(() => false),
}));

vi.mock('@/config/runtime-platform', () => ({
  isRuntimePlatform: (platform: string) =>
    platform === 'web' ? isWebMock() : !isWebMock(),
}));

describe('agent-polyfills', () => {
  const globalRecord = globalThis as unknown as Record<string, unknown>;
  const originalStructuredClone = globalRecord.structuredClone;
  const originalTextEncoderStream = globalRecord.TextEncoderStream;
  const originalTextDecoderStream = globalRecord.TextDecoderStream;

  beforeEach(() => {
    vi.resetModules();
    isWebMock.mockReturnValue(false);
  });

  afterEach(() => {
    globalRecord.structuredClone = originalStructuredClone;
    globalRecord.TextEncoderStream = originalTextEncoderStream;
    globalRecord.TextDecoderStream = originalTextDecoderStream;
  });

  it('installs missing structuredClone and TextEncoder/DecoderStream on native platforms', async () => {
    globalRecord.structuredClone = undefined;
    globalRecord.TextEncoderStream = undefined;
    globalRecord.TextDecoderStream = undefined;

    await import('./agent-polyfills');

    expect(typeof globalRecord.structuredClone).toBe('function');
    expect(typeof globalRecord.TextEncoderStream).toBe('function');
    expect(typeof globalRecord.TextDecoderStream).toBe('function');
  });

  it('preserves existing global implementations when already defined', async () => {
    const customClone = vi.fn();
    const customEncoder = vi.fn();
    const customDecoder = vi.fn();
    globalRecord.structuredClone = customClone;
    globalRecord.TextEncoderStream = customEncoder;
    globalRecord.TextDecoderStream = customDecoder;

    await import('./agent-polyfills');

    expect(globalRecord.structuredClone).toBe(customClone);
    expect(globalRecord.TextEncoderStream).toBe(customEncoder);
    expect(globalRecord.TextDecoderStream).toBe(customDecoder);
  });

  it('is a no-op on web platform', async () => {
    isWebMock.mockReturnValue(true);
    globalRecord.structuredClone = undefined;
    globalRecord.TextEncoderStream = undefined;
    globalRecord.TextDecoderStream = undefined;

    await import('./agent-polyfills');

    expect(globalRecord.structuredClone).toBeUndefined();
    expect(globalRecord.TextEncoderStream).toBeUndefined();
    expect(globalRecord.TextDecoderStream).toBeUndefined();
  });
});
