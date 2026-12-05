// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const slugDirectory = dirname(fileURLToPath(import.meta.url));

describe('storefront [slug] PPR shell boundaries', () => {
  it('renders route children outside the root [slug] B:0 Suspense boundary', () => {
    const pprShellSource = readFileSync(
      resolve(slugDirectory, 'storefront-ppr-static-shell.tsx'),
      'utf8'
    );
    const rootLayoutSource = readFileSync(
      resolve(slugDirectory, 'layout.tsx'),
      'utf8'
    );

    expect(pprShellSource).toMatch(
      /<div className="storefront-ppr-static-shell__content">\{children\}<\/div>/
    );
    expect(pprShellSource).not.toMatch(
      /<Suspense[\s\S]*storefront-ppr-static-shell__content[\s\S]*<\/Suspense>/
    );
    expect(rootLayoutSource).toContain('<StorefrontClientShell');
    // Even an unused named export brings its server imports' client references
    // into the initial bundle for every route below this layout.
    expect(rootLayoutSource).not.toContain("from './storefront-shell-frame'");
    expect(rootLayoutSource).not.toMatch(
      /<StorefrontLayoutContent[\s\S]*>[\s\S]*\{props\.children\}[\s\S]*<\/StorefrontLayoutContent>/
    );
  });
});
