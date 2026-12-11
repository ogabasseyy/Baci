import { isRuntimePlatform } from '@/config/runtime-platform';

if (!isRuntimePlatform('web')) {
  const globalRecord = globalThis as unknown as Record<string, unknown>;

  if (typeof globalRecord.structuredClone !== 'function') {
    const structuredCloneModule = require('@ungap/structured-clone') as {
      default?: unknown;
    };
    if (typeof structuredCloneModule.default === 'function') {
      globalRecord.structuredClone = structuredCloneModule.default;
    }
  }

  if (
    typeof globalRecord.TextEncoderStream !== 'function' ||
    typeof globalRecord.TextDecoderStream !== 'function'
  ) {
    const streamsEncoding = require('@stardazed/streams-text-encoding') as {
      TextDecoderStream?: unknown;
      TextEncoderStream?: unknown;
    };
    if (
      typeof globalRecord.TextEncoderStream !== 'function' &&
      typeof streamsEncoding.TextEncoderStream === 'function'
    ) {
      globalRecord.TextEncoderStream = streamsEncoding.TextEncoderStream;
    }
    if (
      typeof globalRecord.TextDecoderStream !== 'function' &&
      typeof streamsEncoding.TextDecoderStream === 'function'
    ) {
      globalRecord.TextDecoderStream = streamsEncoding.TextDecoderStream;
    }
  }
}
