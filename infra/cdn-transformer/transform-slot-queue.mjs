import { MAX_CONCURRENT_TRANSFORMS, TRANSFORM_TIMEOUT_MS } from './config.mjs';

const transformQueue = [];
export const MAX_PENDING_QUEUE_WAVES = 4;
export const MAX_PENDING_TRANSFORMS =
  MAX_CONCURRENT_TRANSFORMS * MAX_PENDING_QUEUE_WAVES;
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

function createTransformQueueTimeoutError(timeoutMs) {
  const error = new Error(
    `Image transform queue wait timed out after ${timeoutMs}ms`
  );
  error.statusCode = 504;
  return error;
}

function releaseTransformSlot() {
  activeTransforms = Math.max(0, activeTransforms - 1);
  while (transformQueue.length > 0) {
    const nextTransform = transformQueue.shift();
    if (nextTransform?.grant()) {
      return;
    }
  }
}

export function acquireTransformSlot(
  queueTimeoutMs = MAX_PENDING_QUEUE_WAVES * TRANSFORM_TIMEOUT_MS
) {
  if (activeTransforms < MAX_CONCURRENT_TRANSFORMS) {
    activeTransforms += 1;
    return releaseTransformSlot;
  }

  if (transformQueue.length >= MAX_PENDING_TRANSFORMS) {
    return Promise.reject(createTransformQueueFullError());
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId;
    const entry = {
      grant() {
        if (settled) {
          return false;
        }
        settled = true;
        clearTimeout(timeoutId);
        activeTransforms += 1;
        resolve(releaseTransformSlot);
        return true;
      },
    };

    if (Number.isFinite(queueTimeoutMs) && queueTimeoutMs > 0) {
      timeoutId = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        const index = transformQueue.indexOf(entry);
        if (index !== -1) {
          transformQueue.splice(index, 1);
        }
        reject(createTransformQueueTimeoutError(queueTimeoutMs));
      }, queueTimeoutMs);
    }

    transformQueue.push(entry);
  });
}
