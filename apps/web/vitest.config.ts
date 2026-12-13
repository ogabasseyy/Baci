import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';
import { escapeGlob } from './vitest.escape-glob';
import { JSDOM_HOLDOUT_FILES } from './vitest.jsdom-holdouts';
import { NODE_PROJECT_FOLDERS } from './vitest.node-folders';
import { repositoryScanExcludes } from './vitest.repository-scans';
import { SlowFilesFirstSequencer } from './vitest.sequencer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const appRequire = createRequire(path.join(__dirname, 'package.json'));

function resolveTestingLibraryReactPath() {
  try {
    // ESM lets Vite apply the app's React aliases. CJS require() would load
    // the testing library's separate hoisted peer and trigger invalid hooks.
    const packageJsonPath = require.resolve(
      '@testing-library/react/package.json'
    );
    const metadata = require(packageJsonPath) as { module?: string };
    if (!metadata.module)
      throw new Error('Testing Library must publish an ESM entry');
    return path.resolve(path.dirname(packageJsonPath), metadata.module);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to resolve @testing-library/react: ${message}`);
  }
}

const testingLibraryReactPath = resolveTestingLibraryReactPath();
const reactPath = appRequire.resolve('react');
const reactJsxRuntimePath = appRequire.resolve('react/jsx-runtime');
const reactJsxDevRuntimePath = appRequire.resolve('react/jsx-dev-runtime');
const reactDomPath = appRequire.resolve('react-dom');
const reactDomClientPath = appRequire.resolve('react-dom/client');
const reactDomTestUtilsPath = appRequire.resolve('react-dom/test-utils');
const reactDomServerPath = appRequire.resolve('react-dom/server');
// `vitest --changed` follows imports only. This provider also selects the tests
// that read a changed data file (SQL, docs, workflows) through fs. It lives in
// .github/scripts together with the path classes it imports; a sparse checkout
// may leave them out, and Vitest then falls back to its own git provider
// instead of failing to start (it loads the provider on every run).
const changedFilesProvider = path.resolve(
  __dirname,
  '../../.github/scripts/vitest-changed-files-provider.mjs'
);
const changedFilesPaths = path.resolve(
  __dirname,
  '../../.github/scripts/resolve-ci-test-plan-paths.mjs'
);
const sharedPackagePath = path.resolve(__dirname, '../../packages/shared/src');
const sharedAliases = [
  {
    find: /^@baci\/shared\/experience$/,
    replacement: path.join(sharedPackagePath, 'experience/index.ts'),
  },
  {
    find: /^@baci\/shared$/,
    replacement: path.join(sharedPackagePath, 'index.ts'),
  },
  {
    find: /^@baci\/shared\/types$/,
    replacement: path.join(sharedPackagePath, 'types/index.ts'),
  },
  {
    find: /^@baci\/shared\/constants$/,
    replacement: path.join(sharedPackagePath, 'constants/index.ts'),
  },
  {
    find: /^@baci\/shared\/imei$/,
    replacement: path.join(sharedPackagePath, 'imei/index.ts'),
  },
  {
    find: /^@baci\/shared\/contracts$/,
    replacement: path.join(sharedPackagePath, 'contracts/index.ts'),
  },
  {
    find: /^@baci\/shared\/cart$/,
    replacement: path.join(sharedPackagePath, 'cart/index.ts'),
  },
  {
    find: /^@baci\/shared\/lib$/,
    replacement: path.join(sharedPackagePath, 'lib/index.ts'),
  },
  {
    find: /^@baci\/shared\/schemas$/,
    replacement: path.join(sharedPackagePath, 'schemas/index.ts'),
  },
  {
    find: /^@baci\/shared\/schemas\/merchant-settings$/,
    replacement: path.join(sharedPackagePath, 'schemas/merchant-settings.ts'),
  },
  {
    find: /^@baci\/shared\/receipt$/,
    replacement: path.join(sharedPackagePath, 'receipt/index.ts'),
  },
  {
    find: /^@baci\/shared\/storefront$/,
    replacement: path.join(sharedPackagePath, 'storefront/index.ts'),
  },
  {
    find: /^@baci\/shared\/gmc-feed$/,
    replacement: path.join(sharedPackagePath, 'gmc-feed/index.ts'),
  },
];

// Test files of the folders listed in vitest.node-folders.ts. The `node`
// project runs these except the files listed in vitest.jsdom-holdouts.ts; the
// `jsdom` project excludes all of them; the `jsdom-holdouts` project runs the
// holdouts. So every test file belongs to exactly one project. `.tsx` tests
// are never matched by the node globs.
const nodeProjectTestGlobs = NODE_PROJECT_FOLDERS.map(
  (folder) => `${escapeGlob(folder)}/**/*.{test,spec}.?(c|m)[jt]s`
);
const jsdomHoldoutGlobs = JSDOM_HOLDOUT_FILES.map(escapeGlob);

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(__dirname, './src') },
      {
        find: /^@testing-library\/react$/,
        replacement: testingLibraryReactPath,
      },
      { find: /^react$/, replacement: reactPath },
      { find: /^react\/jsx-runtime$/, replacement: reactJsxRuntimePath },
      { find: /^react\/jsx-dev-runtime$/, replacement: reactJsxDevRuntimePath },
      { find: /^react-dom$/, replacement: reactDomPath },
      { find: /^react-dom\/client$/, replacement: reactDomClientPath },
      { find: /^react-dom\/test-utils$/, replacement: reactDomTestUtilsPath },
      { find: /^react-dom\/server$/, replacement: reactDomServerPath },
      ...sharedAliases,
    ],
    dedupe: ['react', 'react-dom', '@testing-library/react'],
  },
  ssr: {
    noExternal: true,
  },
  test: {
    exclude: [
      ...configDefaults.exclude,
      'tools/builder-auth/*.node.test.ts',
      'tools/builder-pilot/*.node.test.ts',
      // This subprocess suite uses node:test in the CI builder-auth step.
      'tools/builder-pilot/ops/rehearse-rootless.test.mjs',
      'experience-runtime/*.test.mjs',
      'tools/experience-runner/**',
      'tools/experience-sql/**',
      'tests/experience-authoring/**',
      'tests/experience-performance/**',
      'tests/experience-durable/**',
      'tests/experience-lifecycle/**',
      'tests/experience-commerce/**/*.node.test.ts',
      'tests/experience-commerce/**/*.integration.test.ts',
      'tests/builder-chatgpt/experience-upload.test.ts',
      'tests/experience-browser/**/*.test.ts',
      // These node:test suites run in the dedicated synthetic handoff workflow.
      'tools/chatwoot-handoff-ci/*.test.mjs',
      // Whole-repository scans: CI runs them in their own job (vitest.repository-scans.ts).
      ...repositoryScanExcludes(),
    ],
    globals: true,
    testTimeout: 10_000,
    ...(existsSync(changedFilesProvider) && existsSync(changedFilesPaths)
      ? { experimental: { vcsProvider: changedFilesProvider } }
      : {}),
    // Cap worker parallelism when running locally (e.g. the pre-push hook) to
    // avoid OOM/SIGTERM under memory pressure — each jsdom worker is heavy and
    // the full suite spawns one per core. CI (process.env.CI) keeps full
    // parallelism for speed.
    ...(process.env.CI ? {} : { maxWorkers: '50%', minWorkers: 1 }),
    // Start the few multi-minute tests first (vitest.slow-test-files.ts). Only
    // the order inside a run or CI shard changes; the `--shard` split does not.
    // Vitest sequences all projects together and a project cannot set its own
    // sequencer, so this one root setting covers node, jsdom and holdouts.
    sequence: { sequencer: SlowFilesFirstSequencer },
    alias: {
      '@/app/(platform)/onboarding/actions': path.resolve(
        __dirname,
        './src/app/(platform)/onboarding/__mocks__/actions.ts'
      ),
    },
    server: {
      deps: {
        inline: true,
      },
    },
    // The projects share everything above (`extends: true`). Only what differs
    // is set here. Vite merges arrays, so `setupFiles` must stay out of the
    // shared config above or both setups would load in every project.
    projects: [
      {
        extends: true,
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          setupFiles: [path.join(__dirname, 'vitest.setup.ts')],
          exclude: nodeProjectTestGlobs,
        },
      },
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          setupFiles: [path.join(__dirname, 'vitest.setup.node.ts')],
          include: nodeProjectTestGlobs,
          exclude: jsdomHoldoutGlobs,
        },
      },
      {
        // jsdom for tests that sit in a node folder but cannot take a docblock.
        extends: true,
        test: {
          name: 'jsdom-holdouts',
          environment: 'jsdom',
          setupFiles: [path.join(__dirname, 'vitest.setup.ts')],
          include: jsdomHoldoutGlobs,
        },
      },
    ],
  },
});
