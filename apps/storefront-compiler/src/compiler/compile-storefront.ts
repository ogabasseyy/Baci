import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import {
  ALLOWED_STOREFRONT_PACKAGES,
  type CspGovernanceSummary,
  parseWorkerStorefrontManifest,
  summarizeCspGovernance,
  WORKER_COMPILER_LIMITS,
  type WorkerStorefrontManifest,
} from '../schemas/worker-manifest';
import {
  COMPILER_ROOT,
  createClosedStorefrontGraphPlugin,
  StorefrontCompilerError,
} from './closed-graph-plugin';
import { rewriteCssDeclaredAssetUrls } from './css-asset-rewriter';
import {
  computeManifestSourceDigest,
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
  metrics: {
    workerRawBytes: number;
    workerGzipBytes: number;
    clientRawBytes: number;
    clientGzipBytes: number;
    cssRawBytes: number;
    cssGzipBytes: number;
  };
  /** Enforced zero-binding contract so User Workers cannot bypass Outbound Worker. */
  bindings: readonly [];
  cspGovernance: CspGovernanceSummary;
}

/**
 * Compiles a merchant storefront manifest into an isolated Worker + client release.
 *
 * Security is enforced by architectural origin separation and capability boundaries rather than in-realm JS monkey-patching:
 * 1. Closed-graph esbuild + Tailwind v4 resolution (pinned package allowlist, virtual files, declared assets).
 * 2. Zero-binding V8 isolate (`bindings: []`) + Outbound Worker (`merchant_id` bound from dispatch params) + runtime SSR try/catch fallback.
 * 3. Browser origin & CSP isolation: `composable` releases enforce an opaque `null` origin via `<iframe sandbox="allow-scripts">` and HTTP `CSP: sandbox allow-scripts`; `full-code` releases execute exclusively on dedicated cookieless, storage-isolated edge origins (`https://<merchantSlug>.mybaci.store` or `https://<preview>.baci-preview.com`, never `*.usebaci.com` or Next.js app hosts), governed by HTTP CSP (`script-src 'self'`, `connect-src`, `webrtc 'block'`, `worker-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `object-src 'none'`, `frame-src 'none'`) and fail-closed Navigation API routing.
 */
export async function compileStorefrontWorker(
  rawInput: unknown
): Promise<CompiledStorefrontRelease> {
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
    const code = message.includes('exceeds')
      ? 'BUDGET_EXCEEDED'
      : 'GRAPH_ESCAPE_BLOCKED';
    throw new StorefrontCompilerError(code, message);
  }
  const declaredPackages = new Set<string>(['react', 'react-dom']);
  for (const pkg of manifest.packages) {
    if ((ALLOWED_STOREFRONT_PACKAGES as readonly string[]).includes(pkg.name)) {
      declaredPackages.add(pkg.name);
    }
  }
  const declaredAssetIds = new Set(manifest.assets.map((a) => a.assetId));
  const assetsMap = Object.fromEntries(
    manifest.assets.map((a) => [a.assetId, `/assets/${a.assetId}`])
  );
  const canonicalHostOrigin =
    manifest.hostOrigin ??
    (manifest.mode === 'full-code'
      ? `https://${manifest.merchantSlug}.mybaci.store`
      : `https://${manifest.merchantSlug}.usebaci.com`);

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
  const clientEntryName = '__baci_client_entry__.tsx';
  clientVirtualFiles.set(
    clientEntryName,
    buildClientHydrationEntrySource(
      PREBUNDLE_VIRTUAL_ENTRY,
      assetsMap,
      manifest.routes,
      manifest.previewOrigin,
      canonicalHostOrigin,
      manifest.mode,
      manifest.merchantSlug
    )
  );

  let clientBuild: Awaited<ReturnType<typeof build>>;
  try {
    clientBuild = await build({
      entryPoints: [clientEntryName],
      absWorkingDir: COMPILER_ROOT,
      bundle: true,
      platform: 'browser',
      format: 'iife',
      jsx: 'automatic',
      write: false,
      minify: true,
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        createClosedStorefrontGraphPlugin({
          virtualFiles: clientVirtualFiles,
          declaredPackages,
          declaredAssetIds,
        }),
      ],
    });
  } catch (error) {
    if (error instanceof StorefrontCompilerError) throw error;
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      error instanceof Error ? error.message : 'Client bundle failed'
    );
  }

  const clientCode = clientBuild.outputFiles?.[0]?.text ?? '';
  const clientRawBytes = Buffer.byteLength(clientCode, 'utf8');
  const clientGzipBytes = gzipSync(Buffer.from(clientCode, 'utf8')).byteLength;
  if (
    !clientCode ||
    clientGzipBytes > WORKER_COMPILER_LIMITS.maxClientGzipBytes
  ) {
    throw new StorefrontCompilerError(
      'BUDGET_EXCEEDED',
      `Client JS bundle (${clientGzipBytes} gzipped bytes) exceeds 150 KiB budget`
    );
  }

  const clientHash = sha256Hex([clientCode]).slice(0, 12);
  const clientAssetPath = `/_baci/assets/client.${clientHash}.js`;

  const workerVirtualFiles = new Map(
    manifest.files.map((f) => [f.path, f.content])
  );
  const workerPrebundledSource = await prebundleMerchantEntrySource({
    entry: manifest.entry,
    virtualFiles: workerVirtualFiles,
    declaredPackages,
    declaredAssetIds,
    targetRuntime: 'worker',
  });
  workerVirtualFiles.set(PREBUNDLE_VIRTUAL_ENTRY, workerPrebundledSource);

  const cssPathPlaceholder = '/_baci/assets/styles.__CSSHASH12_.css';
  const workerEntryName = '__baci_worker_entry__.tsx';
  workerVirtualFiles.set(
    workerEntryName,
    buildWorkerSsrEntrySource({
      manifest: { ...manifest, entry: PREBUNDLE_VIRTUAL_ENTRY },
      cssAssetPath: cssPathPlaceholder,
      clientAssetPath,
    })
  );

  let workerBuild: Awaited<ReturnType<typeof build>>;
  try {
    workerBuild = await build({
      entryPoints: [workerEntryName],
      absWorkingDir: COMPILER_ROOT,
      bundle: true,
      platform: 'neutral',
      format: 'esm',
      conditions: ['workerd', 'worker', 'browser', 'import'],
      mainFields: ['browser', 'module', 'main'],
      jsx: 'automatic',
      write: false,
      minify: true,
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        createClosedStorefrontGraphPlugin({
          virtualFiles: workerVirtualFiles,
          declaredPackages,
          declaredAssetIds,
        }),
      ],
    });
  } catch (error) {
    if (error instanceof StorefrontCompilerError) throw error;
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      error instanceof Error ? error.message : 'Worker bundle failed'
    );
  }

  const workerTemplateCode = workerBuild.outputFiles?.[0]?.text ?? '';
  const sourceDigest = computeManifestSourceDigest(manifest);
  const cssTemplate = rewriteCssDeclaredAssetUrls(
    compiledCss.css,
    `/published/${manifest.merchantSlug}/__BACI_BUILD_DIGEST__`,
    declaredAssetIds
  );
  const buildDigest = sha256Hex([
    sourceDigest,
    workerTemplateCode,
    clientCode,
    cssTemplate,
  ]);
  const cssCode = cssTemplate.replaceAll('__BACI_BUILD_DIGEST__', buildDigest);
  const cssRawBytes = Buffer.byteLength(cssCode, 'utf8');
  const cssGzipBytes = gzipSync(Buffer.from(cssCode, 'utf8')).byteLength;
  if (
    cssRawBytes > WORKER_COMPILER_LIMITS.maxCssRawBytes ||
    cssGzipBytes > WORKER_COMPILER_LIMITS.maxCssGzipBytes
  ) {
    throw new StorefrontCompilerError(
      'BUDGET_EXCEEDED',
      `Compiled CSS (${cssRawBytes} raw / ${cssGzipBytes} gzipped bytes) exceeds stylesheet budget`
    );
  }
  const cssHash = sha256Hex([cssCode]).slice(0, 12);
  const cssAssetPath = `/_baci/assets/styles.${cssHash}.css`;
  const workerCode = workerTemplateCode.replaceAll(
    cssPathPlaceholder,
    cssAssetPath
  );
  const workerRawBytes = Buffer.byteLength(workerCode, 'utf8');
  const workerGzipBytes = gzipSync(Buffer.from(workerCode, 'utf8')).byteLength;
  if (
    !workerCode ||
    workerGzipBytes > WORKER_COMPILER_LIMITS.maxWorkerGzipBytes
  ) {
    throw new StorefrontCompilerError(
      'BUDGET_EXCEEDED',
      `Worker SSR bundle (${workerGzipBytes} gzipped bytes) exceeds 1 MiB budget`
    );
  }

  return {
    buildDigest,
    sourceDigest,
    workerCode,
    clientCode,
    cssCode,
    assets: { clientAssetPath, cssAssetPath },
    metrics: {
      workerRawBytes,
      workerGzipBytes,
      clientRawBytes,
      clientGzipBytes,
      cssRawBytes,
      cssGzipBytes,
    },
    bindings: [],
    cspGovernance: summarizeCspGovernance(manifest.cspAllowlist),
  };
}
