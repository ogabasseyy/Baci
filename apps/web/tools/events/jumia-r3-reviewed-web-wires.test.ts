import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { eventPipelineGovernedPaths } from './event-pipeline-governed-paths';
import { jumiaRoot, reviewedWebWires } from './jumia-r3-reviewed-web-wires';

describe('reviewed Jumia wire pins', () => {
  it('allows only the reviewed sender paths under the Jumia library', () => {
    expect(jumiaRoot).toBe('apps/web/src/lib/jumia/');
    const names = [
      'jumia-create-product-transport.ts',
      'jumia-create-read-once.ts',
      'vps-order-send.ts',
      'web-order-expo-acceptance.ts',
      'web-order-expo-receipts.ts',
      'web-operational-shops-transport.ts',
      'web-stock-post-transport.ts',
      'web-stock-read-transport.ts',
      'web-stock-target-proof.ts',
    ];
    expect(new Set(reviewedWebWires.keys())).toEqual(
      new Set(names.map((name) => jumiaRoot + name))
    );
  });

  it('pins each reviewed sender to its exact source bytes', () => {
    const repoRoot = eventPipelineGovernedPaths.repoRoot();
    for (const [path, digest] of reviewedWebWires) {
      const source = readFileSync(join(repoRoot, path));
      expect(createHash('sha256').update(source).digest('hex'), path).toBe(
        digest
      );
    }
  });
});
