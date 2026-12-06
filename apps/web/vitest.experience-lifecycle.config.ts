import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@\//,
        replacement: new URL('./src/', import.meta.url).pathname,
      },
      {
        find: /^@baci\/experience-sdk$/,
        replacement: new URL(
          '../../packages/experience-sdk/src/index.ts',
          import.meta.url
        ).pathname,
      },
      {
        find: /^@baci\/shared\/experience$/,
        replacement: new URL(
          '../../packages/shared/src/experience/index.ts',
          import.meta.url
        ).pathname,
      },
      {
        find: /^@baci\/shared\/experience\/(.*)$/,
        replacement: `${new URL('../../packages/shared/src/experience/', import.meta.url).pathname}$1`,
      },
      {
        find: /^@baci\/storefront-compiler\/asset-remap$/,
        replacement: new URL(
          '../../apps/storefront-compiler/src/compiler/remap-catalog-asset-id.ts',
          import.meta.url
        ).pathname,
      },
      {
        find: /^@baci\/storefront-compiler$/,
        replacement: new URL(
          '../../apps/storefront-compiler/src/index.ts',
          import.meta.url
        ).pathname,
      },
    ],
  },
  test: {
    environment: 'node',
    include: ['tests/experience-lifecycle/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 180000,
    hookTimeout: 60000,
    passWithNoTests: false,
  },
});
