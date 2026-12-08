import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_SRC_ROOT = join(process.cwd(), 'src');
const STOREFRONT_DIRS = [
  join(WEB_SRC_ROOT, 'app/(storefront)'),
  join(WEB_SRC_ROOT, 'components/storefront'),
];

function collectStorefrontTsxFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectStorefrontTsxFiles(fullPath, out);
    } else if (fullPath.endsWith('.tsx') && !fullPath.includes('.test.')) {
      out.push(fullPath);
    }
  }
  return out;
}

describe('storefront heading hierarchy', () => {
  it('does not skip heading levels (e.g. h1 to h3 or h2 to h4) in any storefront TSX module', () => {
    const violations: string[] = [];

    for (const dir of STOREFRONT_DIRS) {
      for (const file of collectStorefrontTsxFiles(dir)) {
        const source = readFileSync(file, 'utf8');
        const headings = [...source.matchAll(/<(h[1-6])(?:\s|>)/g)].map(
          (match) => ({
            level: Number(match[1].slice(1)),
            index: match.index ?? 0,
          })
        );

        for (let i = 1; i < headings.length; i += 1) {
          const previous = headings[i - 1];
          const current = headings[i];
          if (current.level > previous.level + 1) {
            const line = source.slice(0, current.index).split('\n').length;
            violations.push(
              `${relative(WEB_SRC_ROOT, file)}:${line} skips h${previous.level} -> h${current.level}`
            );
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
