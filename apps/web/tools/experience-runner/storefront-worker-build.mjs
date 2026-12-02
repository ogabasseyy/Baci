/** One-shot offline Worker compiler inside runsc (--network=none). Candidate code is never evaluated here. */

import { readBoundedUtf8 } from './bounded-input.mjs';
import { compileExperienceWorkerRelease } from './tools/experience-runner/storefront-compiler-bridge.mjs';

const payload = JSON.parse(
  await readBoundedUtf8(process.stdin, 26 * 1024 * 1024)
);
if (
  !payload ||
  typeof payload !== 'object' ||
  typeof payload.merchantSlug !== 'string' ||
  !payload.manifest
) {
  throw Error('Invalid storefront worker build input');
}
const release = await compileExperienceWorkerRelease(payload);
process.stdout.write(JSON.stringify(release), () => process.exit(0));
