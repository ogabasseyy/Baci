import { build } from 'esbuild';
import {
  ALLOWED_STOREFRONT_PACKAGES,
  type CspGovernanceSummary,
  parseWorkerStorefrontManifest,
  summarizeCspGovernance,
  type WorkerStorefrontManifest,
} from '../schemas/worker-manifest';
import {
  assertTrustedBridgeOverlaySource,
  buildDeclaredAssetsMap,
} from './bridge-entry-overlay';
import {
  COMPILER_ROOT,
  createClosedStorefrontGraphPlugin,
  StorefrontCompilerError,
} from './closed-graph-plugin';
import { rewriteJsDeclaredAssetUrls } from './css-asset-rewriter';
import {
  finalizeCompiledStorefrontArtifacts,
  sha256Hex,
} from './manifest-source-digest';
import {
  PREBUNDLE_VIRTUAL_ENTRY,
  prebundleMerchantEntrySource,
} from './prebundle-merchant-entry';
import { compileStorefrontTailwindCss } from './tailwind-css';
import {
  buildClientHydrationEntrySource,
  buildWorkerSsrEntrySource,
} from './worker-runtime-template';

export { StorefrontCompilerError };
export interface CompiledStorefrontRelease {
  buildDigest: string;
  sourceDigest: string;
  workerCode: string;
  clientCode: string;
  cssCode: string;
  assets: { clientAssetPath: string; cssAssetPath: string };
  metrics: Record<
    | 'workerRawBytes'
    | 'workerGzipBytes'
    | 'clientRawBytes'
    | 'clientGzipBytes'
    | 'cssRawBytes'
    | 'cssGzipBytes',
    number
  >;
  bindings: readonly [];
  cspGovernance: CspGovernanceSummary;
}
export async function compileStorefrontWorker(
  rawInput: unknown,
  options?: {
    entryOverlaySource?: string;
    assetIdAliases?: Readonly<Record<string, string>>;
  }
): Promise<CompiledStorefrontRelease> {
  if (options?.entryOverlaySource !== undefined)
    assertTrustedBridgeOverlaySource(options.entryOverlaySource);
  let manifest: WorkerStorefrontManifest;
  try {
    manifest = parseWorkerStorefrontManifest(rawInput);
  } catch (error) {
    throw new StorefrontCompilerError(
      'INVALID_MANIFEST',
      error instanceof Error ? error.message : 'Invalid storefront manifest'
    );
  }
  const cspGovernance = summarizeCspGovernance(manifest.cspAllowlist);
  if (cspGovernance.unvettedOrigins.length > 0) {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      `Unvetted CSP origins denied: ${cspGovernance.unvettedOrigins.join(', ')}`
    );
  }
  let compiledCss: Awaited<ReturnType<typeof compileStorefrontTailwindCss>>;
  try {
    compiledCss = await compileStorefrontTailwindCss(manifest);
  } catch (error) {
    if (error instanceof StorefrontCompilerError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new StorefrontCompilerError(
      message.includes('exceeds') ? 'BUDGET_EXCEEDED' : 'GRAPH_ESCAPE_BLOCKED',
      message
    );
  }
  const declaredPackages = new Set<string>([
    'react',
    'react-dom',
    ...(options?.entryOverlaySource ? ['@baci/experience-sdk'] : []),
    ...manifest.packages
      .map((pkg) => pkg.name)
      .filter((n) =>
        (ALLOWED_STOREFRONT_PACKAGES as readonly string[]).includes(n)
      ),
  ]);
  const declaredAssetIds = new Set(manifest.assets.map((a) => a.assetId));
  const hasDeclaredAssets = declaredAssetIds.size > 0;
  const digestPrefixPlaceholder = `/published/${manifest.merchantSlug}/__BACI_BUILD_DIGEST__`;
  const assetsMap = buildDeclaredAssetsMap(
    declaredAssetIds,
    options?.assetIdAliases,
    hasDeclaredAssets ? `${digestPrefixPlaceholder}/assets` : '/assets'
  );
  const canonicalHostOrigin =
    manifest.hostOrigin ??
    `https://${manifest.merchantSlug}.${manifest.mode === 'full-code' ? 'mybaci.store' : 'usebaci.com'}`;
  const clientVirtualFiles = new Map(
    manifest.files.map((f) => [f.path, f.content])
  );
  clientVirtualFiles.set(
    PREBUNDLE_VIRTUAL_ENTRY,
    await prebundleMerchantEntrySource({
      entry: manifest.entry,
      virtualFiles: clientVirtualFiles,
      declaredPackages,
      declaredAssetIds,
      targetRuntime: 'client',
    })
  );
  const runtimeAppEntry = options?.entryOverlaySource
    ? '__baci_bridge_entry__.tsx'
    : PREBUNDLE_VIRTUAL_ENTRY;
  if (options?.entryOverlaySource)
    clientVirtualFiles.set(runtimeAppEntry, options.entryOverlaySource);
  const clientEntryName = '__baci_client_entry__.tsx';
  clientVirtualFiles.set(
    clientEntryName,
    buildClientHydrationEntrySource(
      runtimeAppEntry,
      assetsMap,
      manifest.routes,
      manifest.previewOrigin,
      canonicalHostOrigin,
      manifest.mode,
      manifest.merchantSlug
    )
  );
  const runBundle = async (
    bundleOpts: Parameters<typeof build>[0],
    fallbackMsg: string
  ) => {
    try {
      return await build(bundleOpts);
    } catch (error) {
      if (error instanceof StorefrontCompilerError) throw error;
      throw new StorefrontCompilerError(
        'GRAPH_ESCAPE_BLOCKED',
        error instanceof Error ? error.message : fallbackMsg
      );
    }
  };
  const sharedBuildOpts = {
    absWorkingDir: COMPILER_ROOT,
    bundle: true,
    jsx: 'automatic' as const,
    write: false,
    minify: true,
    logLevel: 'silent' as const,
    define: { 'process.env.NODE_ENV': '"production"' },
  };
  const clientBuild = await runBundle(
    {
      ...sharedBuildOpts,
      entryPoints: [clientEntryName],
      platform: 'browser',
      format: 'iife',
      plugins: [
        createClosedStorefrontGraphPlugin({
          virtualFiles: clientVirtualFiles,
          declaredPackages,
          declaredAssetIds,
        }),
      ],
    },
    'Client bundle failed'
  );
  const clientTemplateCode = rewriteJsDeclaredAssetUrls(
    clientBuild.outputFiles?.[0]?.text ?? '',
    digestPrefixPlaceholder,
    declaredAssetIds
  );
  const clientPathPlaceholder = '/_baci/assets/client.__CLIHASH12_.js';
  const provisionalClientPath = hasDeclaredAssets
    ? clientPathPlaceholder
    : `/_baci/assets/client.${sha256Hex([clientTemplateCode]).slice(0, 12)}.js`;
  const workerVirtualFiles = new Map(
    manifest.files.map((f) => [f.path, f.content])
  );
  workerVirtualFiles.set(
    PREBUNDLE_VIRTUAL_ENTRY,
    await prebundleMerchantEntrySource({
      entry: manifest.entry,
      virtualFiles: workerVirtualFiles,
      declaredPackages,
      declaredAssetIds,
      targetRuntime: 'worker',
    })
  );
  if (options?.entryOverlaySource)
    workerVirtualFiles.set(runtimeAppEntry, options.entryOverlaySource);
  const cssPathPlaceholder = '/_baci/assets/styles.__CSSHASH12_.css';
  const workerEntryName = '__baci_worker_entry__.tsx';
  workerVirtualFiles.set(
    workerEntryName,
    buildWorkerSsrEntrySource({
      manifest: { ...manifest, entry: runtimeAppEntry },
      cssAssetPath: cssPathPlaceholder,
      clientAssetPath: provisionalClientPath,
      assetsMap,
    })
  );
  const workerBuild = await runBundle(
    {
      ...sharedBuildOpts,
      entryPoints: [workerEntryName],
      platform: 'neutral',
      format: 'esm',
      conditions: ['workerd', 'worker', 'browser', 'import'],
      mainFields: ['browser', 'module', 'main'],
      plugins: [
        createClosedStorefrontGraphPlugin({
          virtualFiles: workerVirtualFiles,
          declaredPackages,
          declaredAssetIds,
        }),
      ],
    },
    'Worker bundle failed'
  );

  const workerTemplateBody = rewriteJsDeclaredAssetUrls(
    workerBuild.outputFiles?.[0]?.text ?? '',
    digestPrefixPlaceholder,
    declaredAssetIds
  );
  return finalizeCompiledStorefrontArtifacts({
    manifest,
    compiledCssText: compiledCss.css,
    declaredAssetIds,
    hasDeclaredAssets,
    digestPrefixPlaceholder,
    clientPathPlaceholder,
    cssPathPlaceholder,
    provisionalClientPath,
    clientTemplateCode,
    workerTemplateBody,
    cspGovernance,
  });
}
