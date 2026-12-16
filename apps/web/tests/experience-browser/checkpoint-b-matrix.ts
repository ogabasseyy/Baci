import assert from 'node:assert/strict';
import { type Browser, chromium, firefox, webkit } from 'playwright-core';
import { productionOrigin } from '../../src/lib/experience/production-origins';
import { browserProcessPolicy } from '../../tools/experience-runner/browser-process-policy';
import type { CheckpointBInput } from './checkpoint-b-input';
export function launchBrowser(input: CheckpointBInput) {
  return { chromium, firefox, webkit }[input.engine].launch({
    ...browserProcessPolicy(input.engine, process.env),
    headless: true,
    ...(input.engine === 'chromium' ? { chromiumSandbox: true } : {}),
  });
}
export async function runCaptureMatrix<T extends object>(
  input: CheckpointBInput,
  captureOrigin: (options: CheckpointBInput, shared?: Browser) => Promise<T>
) {
  if (input.secondHostOrigin === undefined) return captureOrigin(input);
  if (
    !input.hostOrigin ||
    input.hostOrigin === input.secondHostOrigin ||
    !input.verificationOnly ||
    input.semanticCapture ||
    !input.pairWidths ||
    input.width !== 390 ||
    input.manifest.routes.length !== 1
  )
    throw Error('INVALID_CAPTURE_PAIR');
  const origins = [
    productionOrigin(input.hostOrigin),
    productionOrigin(input.secondHostOrigin),
  ];
  const browser = await launchBrowser(input);
  try {
    const originPairs = [];
    for (const hostOrigin of origins) {
      const result = await captureOrigin({ ...input, hostOrigin }, browser);
      assert.ok(
        'captures' in result &&
          Array.isArray(result.captures) &&
          result.captures.length === 2,
        'INVALID_CAPTURE_PAIR'
      );
      originPairs.push({ hostOrigin, captures: result.captures });
    }
    return { originPairs };
  } finally {
    await browser.close();
  }
}
