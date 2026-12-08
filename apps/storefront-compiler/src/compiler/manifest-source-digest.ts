import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import {
  type CspGovernanceSummary,
  WORKER_COMPILER_LIMITS,
  type WorkerStorefrontManifest,
} from '../schemas/worker-manifest';
import { StorefrontCompilerError } from './closed-graph-plugin';
import {
  rewriteBundleDeclaredAssetSpans,
  rewriteCssDeclaredAssetUrls,
} from './css-asset-rewriter';

export function sha256Hex(chunks: readonly string[]): string {
  const hash = createHash('sha256');
  for (const chunk of chunks) hash.update(chunk).update('\0');
  return hash.digest('hex');
}

export function formatReleaseIdentityBanner(
  manifest: WorkerStorefrontManifest
): string {
  const assetHashes: Record<string, string> = {};
  for (const a of [...manifest.assets].sort((x, y) =>
    x.assetId < y.assetId ? -1 : x.assetId > y.assetId ? 1 : 0
  )) {
    if (a.sha256) assetHashes[a.assetId] = a.sha256.toLowerCase();
  }
  const isolatedOrigin = `https://${manifest.merchantSlug}.mybaci.store`;
  const shellOrigin = `https://${manifest.merchantSlug}.usebaci.com`;
  const canonicalHost =
    manifest.hostOrigin ??
    (manifest.mode === 'full-code' ? isolatedOrigin : shellOrigin);
  const frameAncestorOrigins = Array.from(
    new Set(
      manifest.mode === 'composable'
        ? [
            'https://usebaci.com',
            ...(manifest.previewOrigin ? [manifest.previewOrigin] : []),
            shellOrigin,
            isolatedOrigin,
            canonicalHost,
          ]
        : [
            'https://usebaci.com',
            ...(manifest.previewOrigin ? [manifest.previewOrigin] : []),
          ]
    )
  );
  const meta = JSON.stringify({
    ...(manifest.merchantId
      ? { merchantId: manifest.merchantId.toLowerCase() }
      : {}),
    merchantSlug: manifest.merchantSlug,
    mode: manifest.mode,
    claimedRoutes: manifest.routes.map((r) => r.path),
    frameAncestorOrigins,
    cspAllowlist: {
      scriptOrigins: [...manifest.cspAllowlist.scriptOrigins].sort(),
      connectOrigins: [...manifest.cspAllowlist.connectOrigins].sort(),
      imgOrigins: [...manifest.cspAllowlist.imgOrigins].sort(),
    },
    hasDeclaredAssets: manifest.assets.length > 0,
    assetHashes,
  });
  return `/*@baci-release:${meta}*/\n`;
}

export function computeManifestSourceDigest(
  manifest: WorkerStorefrontManifest
): string {
  const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const canonicalManifest = {
    format: manifest.format,
    mode: manifest.mode,
    ...(manifest.merchantId
      ? { merchantId: manifest.merchantId.toLowerCase() }
      : {}),
    merchantSlug: manifest.merchantSlug,
    entry: manifest.entry,
    // Route declaration order is intentionally preserved because dynamic route matching order is semantically significant.
    routes: manifest.routes.map((r) => ({ path: r.path, view: r.view })),
    packages: [...manifest.packages].sort((a, b) => cmpStr(a.name, b.name)),
    assets: [...manifest.assets]
      .sort((a, b) => cmpStr(a.assetId, b.assetId))
      .map((a) => ({
        assetId: a.assetId,
        alt: a.alt,
        ...(a.sha256 ? { sha256: a.sha256.toLowerCase() } : {}),
      })),
    themeTokens: {
      primary: manifest.themeTokens.primary,
      secondary: manifest.themeTokens.secondary,
      accent: manifest.themeTokens.accent,
    },
    cspAllowlist: {
      scriptOrigins: [...manifest.cspAllowlist.scriptOrigins].sort(),
      connectOrigins: [...manifest.cspAllowlist.connectOrigins].sort(),
      imgOrigins: [...manifest.cspAllowlist.imgOrigins].sort(),
    },
    ...(manifest.hostOrigin ? { hostOrigin: manifest.hostOrigin } : {}),
    ...(manifest.previewOrigin
      ? { previewOrigin: manifest.previewOrigin }
      : {}),
    files: [...manifest.files]
      .sort((a, b) => cmpStr(a.path, b.path))
      .map((f) => ({ path: f.path, content: f.content })),
  };
  return sha256Hex([JSON.stringify(canonicalManifest)]);
}

export function finalizeCompiledStorefrontArtifacts(options: {
  manifest: WorkerStorefrontManifest;
  sourceDigest?: string;
  assetMapSentinel: string;
  compiledCssText: string;
  declaredAssetIds: ReadonlySet<string>;
  hasDeclaredAssets: boolean;
  digestPrefixPlaceholder: string;
  clientPathPlaceholder: string;
  cssPathPlaceholder: string;
  provisionalClientPath: string;
  rawClientCode: string;
  rawWorkerBody: string;
  cspGovernance: CspGovernanceSummary;
}) {
  const banner = formatReleaseIdentityBanner(options.manifest);
  const sourceDigest =
    options.sourceDigest ?? computeManifestSourceDigest(options.manifest);
  const clientTemplateCode = rewriteBundleDeclaredAssetSpans(
    options.rawClientCode,
    options.assetMapSentinel,
    options.digestPrefixPlaceholder,
    options.declaredAssetIds
  );
  const workerTemplateBody = rewriteBundleDeclaredAssetSpans(
    options.rawWorkerBody,
    options.assetMapSentinel,
    options.digestPrefixPlaceholder,
    options.declaredAssetIds
  );
  const workerTemplateCode = `${banner}${workerTemplateBody}`;
  const cssTemplate = rewriteCssDeclaredAssetUrls(
    options.compiledCssText,
    options.digestPrefixPlaceholder,
    options.declaredAssetIds
  );
  const buildDigest = sha256Hex([
    sourceDigest,
    workerTemplateCode,
    clientTemplateCode,
    cssTemplate,
  ]);
  const resolvedBasePrefix = `/published/${options.manifest.merchantSlug}/${buildDigest}`;
  const clientCode = options.hasDeclaredAssets
    ? rewriteBundleDeclaredAssetSpans(
        options.rawClientCode,
        options.assetMapSentinel,
        resolvedBasePrefix,
        options.declaredAssetIds
      )
    : options.rawClientCode;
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
  const clientAssetPath = options.hasDeclaredAssets
    ? `/_baci/assets/client.${sha256Hex([clientCode]).slice(0, 12)}.js`
    : options.provisionalClientPath;
  const cssCode = rewriteCssDeclaredAssetUrls(
    options.compiledCssText,
    resolvedBasePrefix,
    options.declaredAssetIds
  );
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
  const cssAssetPath = `/_baci/assets/styles.${sha256Hex([cssCode]).slice(0, 12)}.css`;
  const workerWithAssets = options.hasDeclaredAssets
    ? `${banner}${rewriteBundleDeclaredAssetSpans(
        options.rawWorkerBody,
        options.assetMapSentinel,
        resolvedBasePrefix,
        options.declaredAssetIds
      )}`
    : workerTemplateCode;
  const workerCode = workerWithAssets
    .replaceAll(options.clientPathPlaceholder, clientAssetPath)
    .replaceAll(options.cssPathPlaceholder, cssAssetPath);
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
    bindings: [] as const,
    cspGovernance: options.cspGovernance,
  };
}
