import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileStorefrontWorker } from './compiler/compile-storefront';

/** Worst-case 6x JSON \u00XX expansion of 4 MiB UTF-8 source + 2 MiB envelope; paired with OCI build resource limits and the runner transport ceiling of two active jobs. */
export const MAX_STDIN_BYTES = 26 * 1024 * 1024;
export const STDIN_READ_TIMEOUT_MS = 15_000;

async function readStdinUtf8(
  maxBytes = MAX_STDIN_BYTES,
  timeoutMs = STDIN_READ_TIMEOUT_MS
): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  const timer = setTimeout(() => {
    process.stdin.destroy(new Error('Compiler stdin read timed out'));
  }, timeoutMs);
  timer.unref?.();
  try {
    for await (const chunk of process.stdin) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        throw new Error('Compiler stdin payload exceeded 26 MiB wire limit');
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  const raw = await readStdinUtf8();
  const parsed: unknown = JSON.parse(raw);
  const compiled = await compileStorefrontWorker(parsed);
  process.stdout.write(`${JSON.stringify(compiled)}\n`);
}

const isDirectEntry = (() => {
  try {
    return (
      Boolean(process.argv[1]) &&
      realpathSync(process.argv[1]) ===
        realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
})();

if (isDirectEntry) {
  main().catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : 'Storefront compilation failed';
    process.stderr.write(`${JSON.stringify({ error: message })}\n`);
    process.exitCode = 1;
  });
}
