import { build } from 'esbuild';
import { assertValidMerchantAssetLiterals } from './asset-source-guard';
import {
  COMPILER_ROOT,
  createClosedStorefrontGraphPlugin,
  PINNED_PACKAGE_ALLOWLIST,
  StorefrontCompilerError,
} from './closed-graph-plugin';
import { assertNoMerchantCookieAccess } from './cookie-source-guard';
import { assertNoUnresolvedDynamicImports } from './dynamic-import-guard';

export const PREBUNDLE_VIRTUAL_ENTRY = '__baci_prebundled_app__.js';

const SINGLETON_RUNTIME_PACKAGES: ReadonlySet<string> = new Set([
  'react',
  'react-dom',
  '@baci/experience-sdk',
]);

export async function prebundleMerchantEntrySource(options: {
  entry: string;
  virtualFiles: ReadonlyMap<string, string>;
  declaredPackages: ReadonlySet<string>;
  declaredAssetIds: ReadonlySet<string>;
  targetRuntime: 'client' | 'worker';
}): Promise<string> {
  const {
    entry,
    virtualFiles,
    declaredPackages,
    declaredAssetIds,
    targetRuntime,
  } = options;
  const resolvedExternalDynamicImports = new Set<string>();
  try {
    // First link all merchant-authored modules with third-party packages externalized
    // so cross-module browser-global aliases and exported string constants are verified together.
    const merchantGraphOnly = await build({
      entryPoints: [entry],
      absWorkingDir: COMPILER_ROOT,
      bundle: true,
      platform: targetRuntime === 'client' ? 'browser' : 'neutral',
      format: 'esm',
      jsx: 'automatic',
      legalComments: 'none',
      treeShaking: false,
      write: false,
      minify: false,
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        createClosedStorefrontGraphPlugin({
          virtualFiles,
          declaredPackages,
          declaredAssetIds,
          externalSingletons: PINNED_PACKAGE_ALLOWLIST,
        }),
      ],
    });
    const rawMerchantGraph = merchantGraphOnly.outputFiles?.[0]?.text ?? '';
    let firstModuleOffset = -1;
    for (const vPath of virtualFiles.keys()) {
      const markerIdx = rawMerchantGraph.indexOf(`// source:${vPath}\n`);
      if (
        markerIdx !== -1 &&
        (firstModuleOffset === -1 || markerIdx < firstModuleOffset)
      ) {
        firstModuleOffset = markerIdx;
      }
    }
    const strippedMerchantGraph =
      firstModuleOffset > 0
        ? `function __export() {}\n${rawMerchantGraph.slice(firstModuleOffset)}`
        : rawMerchantGraph;
    assertNoMerchantCookieAccess(entry, strippedMerchantGraph, 'js');
    assertValidMerchantAssetLiterals(
      entry,
      strippedMerchantGraph,
      'js',
      declaredAssetIds
    );

    const result = await build({
      entryPoints: [entry],
      absWorkingDir: COMPILER_ROOT,
      bundle: true,
      platform: targetRuntime === 'client' ? 'browser' : 'neutral',
      ...(targetRuntime === 'worker'
        ? {
            conditions: ['workerd', 'worker', 'browser', 'import'],
            mainFields: ['browser', 'module', 'main'],
          }
        : {}),
      format: 'esm',
      jsx: 'automatic',
      legalComments: 'none',
      treeShaking: true,
      write: false,
      minify: false,
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        createClosedStorefrontGraphPlugin({
          virtualFiles,
          declaredPackages,
          declaredAssetIds,
          externalSingletons: SINGLETON_RUNTIME_PACKAGES,
          resolvedExternalDynamicImports,
        }),
      ],
    });
    const outputCode = result.outputFiles?.[0]?.text ?? '';
    assertNoUnresolvedDynamicImports(
      outputCode,
      resolvedExternalDynamicImports,
      true
    );
    return outputCode;
  } catch (error) {
    if (error instanceof StorefrontCompilerError) throw error;
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      error instanceof Error ? error.message : 'Merchant prebundle failed'
    );
  }
}
