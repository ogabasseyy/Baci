import { MAX_CONCURRENT_TRANSFORMS } from './config.mjs';

const transformQueue = [];
export const MAX_PENDING_TRANSFORMS = MAX_CONCURRENT_TRANSFORMS * 4;
let activeTransforms = 0;

const UNSUPPORTED_SOURCE_CODEC_PATTERN =
  /heif:\s*Invalid input|Bitstream not supported by this decoder/i;

export function isUnsupportedSourceCodecError(error) {
  return (
    error instanceof Error &&
    !Number.isInteger(error.statusCode) &&
    UNSUPPORTED_SOURCE_CODEC_PATTERN.test(error.message)
  );
}

export function logCleanupError(error) {
  if (error?.code === 'ENOENT') {
    return;
  }
  console.warn('Failed to remove temporary transform file', error);
}

function createTransformQueueFullError() {
  const error = new Error('Image transform queue is full');
  error.statusCode = 503;
  return error;
}

function releaseTransformSlot() {
  activeTransforms = Math.max(0, activeTransforms - 1);
  const nextTransform = transformQueue.shift();
  if (nextTransform) {
    nextTransform();
  }
}

export function acquireTransformSlot() {
  if (activeTransforms < MAX_CONCURRENT_TRANSFORMS) {
    activeTransforms += 1;
    return releaseTransformSlot;
  }

  if (transformQueue.length >= MAX_PENDING_TRANSFORMS) {
    return Promise.reject(createTransformQueueFullError());
  }

  return new Promise((resolve) => {
    transformQueue.push(() => {
      activeTransforms += 1;
      resolve(releaseTransformSlot);
    });
  });
}
