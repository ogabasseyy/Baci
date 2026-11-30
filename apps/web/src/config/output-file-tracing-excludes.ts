/**
 * Exclude non-runtime source, test, tooling, and static public directories
 * from serverless function file traces so functions stay well below
 * Vercel's 250 MB uncompressed limit. Runtime `.mjs` cache handlers under
 * `src/lib/cache/*.mjs` remain included.
 */
export const OUTPUT_FILE_TRACING_EXCLUDES: Record<string, string[]> = {
  '*': [
    './src/**/*.ts',
    './src/**/*.tsx',
    './src/**/*.css',
    './src/**/*.scss',
    './src/**/*.md',
    './src/**/*.json',
    './src/**/*.png',
    './src/**/*.jpg',
    './src/**/*.jpeg',
    './src/**/*.gif',
    './src/**/*.ico',
    './src/**/*.webp',
    './src/**/*.avif',
    './src/**/*.svg',
    './src/**/*.woff',
    './src/**/*.woff2',
    './src/**/*.ttf',
    './src/**/*.mp4',
    // Omit leading `./` so this glob isn't misclassified as a relative `.test.mjs` import
    // by `shared-test-fixtures-import-boundary.test.ts`; Next resolves both identically.
    'src/**/*.test.mjs',
    './public/**/*',
    './orphaned_images_sample/**/*',
    './tools/**/*',
    './mcp-server/**/*',
    './scripts-tmp/**/*',
    './tests/**/*',
    './docs/**/*',
  ],
};
