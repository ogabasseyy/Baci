import { createHash } from 'node:crypto';
import type { WorkerStorefrontManifest } from '../schemas/worker-manifest';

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
