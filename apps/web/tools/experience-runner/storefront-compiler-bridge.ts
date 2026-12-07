import path from 'node:path';
import type { ExperienceManifest } from '@baci/shared/experience';
import {
  ALLOWED_STOREFRONT_PACKAGES,
  type AllowedStorefrontPackage,
  assertValidMerchantAssetLiterals,
  BANNED_MERCHANT_SUBPATH_SPECIFIERS,
  buildBridgeEntryAdapterSource,
  type CompiledStorefrontRelease,
  type CspAllowlist,
  compileStorefrontTailwindCss,
  compileStorefrontWorker,
  isProhibitedImportSpecifier,
  isValidCollectionRouteParams,
  isValidProductRouteParams,
  remapReservedCatalogAssetId,
  validateAndNormalizeMerchantCss,
  type WorkerStorefrontManifest,
} from '@baci/storefront-compiler';
import { parseExperienceManifest } from '../../src/schemas/experience-manifest';

function buildManifestAssetAliasTable(
  assets: ExperienceManifest['assets']
): Record<string, string> {
  const occupied = new Set(assets.map((a) => a.assetId));
  const aliases: Record<string, string> = {};
  for (const asset of assets) {
    if (!asset.assetId.startsWith('catalog-product-')) continue;
    const mapped = remapReservedCatalogAssetId(asset.assetId, occupied);
    occupied.add(mapped);
    aliases[asset.assetId] = mapped;
  }
  return aliases;
}

function rewriteRemappedAssetPaths(
  content: string,
  aliases: Readonly<Record<string, string>>
): string {
  const entries = Object.entries(aliases);
  if (entries.length === 0) return content;
  return content.replace(
    /\/assets\/(catalog-product-[a-z0-9-]{0,64})(?![a-z0-9-])/g,
    (full, origId: string) =>
      aliases[origId] ? `/assets/${aliases[origId]}` : full
  );
}

const TAILWIND_IMPORT_RE =
  /@import\s+(?:url\(\s*(?:['"]tailwindcss(?:\/[^'"]*)?['"]|tailwindcss(?:\/[^\s)]*)?)\s*\)|['"]tailwindcss(?:\/[^'"]*)?['"])/i;

export interface ExperienceWorkerCompileInput {
  manifest: ExperienceManifest;
  merchantId?: string;
  merchantSlug: string;
  mode?: 'composable' | 'full-code';
  hostOrigin?: string;
  previewOrigin?: string;
  cspAllowlist?: CspAllowlist;
  declaredAssetHashes?: Readonly<Record<string, string>>;
  themeTokens?: {
    primary: string;
    secondary: string;
    accent: string;
  };
}

export function isDisallowedExperienceImport(
  specifier: string,
  fromMerchantSource: boolean
): boolean {
  if (isProhibitedImportSpecifier(specifier)) return true;
  if (
    fromMerchantSource &&
    BANNED_MERCHANT_SUBPATH_SPECIFIERS.has(specifier.trim())
  ) {
    return true;
  }
  return false;
}

function normalizeWorkerRouteDescriptor(
  route: ExperienceManifest['routes'][number],
  mode: 'composable' | 'full-code'
): WorkerStorefrontManifest['routes'][number] {
  if (mode === 'composable') {
    return {
      path: normalizeComposableRoutePath(route.path, route.view),
      view: route.view,
    };
  }
  if (route.view !== 'collection' && route.view !== 'product') {
    return { path: route.path, view: route.view };
  }
  const segs = route.path.split('/').filter(Boolean);
  const dynamicIndices: number[] = [];
  const paramNames: string[] = [];
  segs.forEach((seg, idx) => {
    if (seg.startsWith('[') && seg.endsWith(']')) {
      dynamicIndices.push(idx);
      paramNames.push(seg.slice(1, -1));
    }
  });
  if (dynamicIndices.length === 0) {
    return { path: route.path, view: 'search' };
  }
  const validParams =
    route.view === 'collection'
      ? isValidCollectionRouteParams(paramNames)
      : isValidProductRouteParams(paramNames);
  if (validParams) {
    return { path: route.path, view: route.view };
  }
  if (dynamicIndices.length === 1) {
    const rewritten = [...segs];
    const dynIdx = dynamicIndices[0];
    if (dynIdx !== undefined) rewritten[dynIdx] = '[handle]';
    return { path: `/${rewritten.join('/')}`, view: route.view };
  }
  return { path: route.path, view: 'search' };
}

function normalizeComposableRoutePath(
  routePath: string,
  view: ExperienceManifest['routes'][number]['view']
): string {
  if (view === 'collection' && /^\/collections\/\[[^\]]+\]$/.test(routePath)) {
    return '/collections/[handle]';
  }
  if (view === 'product' && /^\/products\/\[[^\]]+\]$/.test(routePath)) {
    return '/products/[handle]';
  }
  return routePath;
}

export function toWorkerStorefrontManifest(
  input: ExperienceWorkerCompileInput
): WorkerStorefrontManifest {
  const parsed = parseExperienceManifest(input.manifest);
  const mode = input.mode ?? 'full-code';
  const pkgNames = new Set<AllowedStorefrontPackage>();
  for (const pkg of parsed.packages) {
    if (
      !(ALLOWED_STOREFRONT_PACKAGES as readonly string[]).includes(pkg.name)
    ) {
      throw new Error(`Unsupported package: ${pkg.name}`);
    }
    pkgNames.add(pkg.name as AllowedStorefrontPackage);
  }
  pkgNames.add('react');
  const packages = [...pkgNames].map((name) => ({
    name,
    versionRef: 'platform-pinned' as const,
  }));

  const assetAliases = buildManifestAssetAliasTable(parsed.assets);
  const files = parsed.files.map((file) => ({
    path: file.path,
    content: rewriteRemappedAssetPaths(file.content, assetAliases),
  }));

  return {
    format: 'baci.storefront-worker/v1',
    mode,
    ...(input.merchantId ? { merchantId: input.merchantId } : {}),
    merchantSlug: input.merchantSlug,
    entry: parsed.entry,
    files,
    packages,
    routes: parsed.routes.map((route) =>
      normalizeWorkerRouteDescriptor(route, mode)
    ),
    assets: parsed.assets.map((asset) => {
      const mappedId = assetAliases[asset.assetId] ?? asset.assetId;
      const sha256 =
        input.declaredAssetHashes?.[mappedId] ??
        input.declaredAssetHashes?.[asset.assetId];
      return {
        assetId: mappedId,
        alt: asset.alt || asset.assetId,
        ...(sha256 ? { sha256: sha256.toLowerCase() } : {}),
      };
    }),
    themeTokens: input.themeTokens ?? {
      primary: 'hsl(222 47% 11%)',
      secondary: 'hsl(210 40% 96%)',
      accent: 'hsl(0 84% 60%)',
    },
    cspAllowlist: input.cspAllowlist ?? {
      scriptOrigins: [],
      connectOrigins: [],
      imgOrigins: [],
    },
    ...(input.hostOrigin ? { hostOrigin: input.hostOrigin } : {}),
    ...(input.previewOrigin ? { previewOrigin: input.previewOrigin } : {}),
  };
}

export async function verifyAndCompileExperienceCssAndAssets(
  rawManifest: ExperienceManifest
): Promise<{
  normalizedCssByPath: Map<string, string>;
  tailwindCss: string | null;
}> {
  const manifest = parseExperienceManifest(rawManifest);
  const declaredAssetIds = new Set(
    manifest.assets.map((asset) => asset.assetId)
  );
  const cssPaths = new Set(
    manifest.files
      .filter((file) => file.path.endsWith('.css'))
      .map((file) => file.path)
  );
  const normalizedCssByPath = new Map<string, string>();
  let usesTailwind = false;

  for (const file of manifest.files) {
    const ext = path.posix.extname(file.path).slice(1);
    if (ext === 'css') {
      const normalized = validateAndNormalizeMerchantCss(
        file.content,
        file.path,
        declaredAssetIds,
        cssPaths
      );
      normalizedCssByPath.set(file.path, normalized);
      if (TAILWIND_IMPORT_RE.test(normalized)) {
        usesTailwind = true;
      }
      continue;
    }
    if (['tsx', 'ts', 'jsx', 'js'].includes(ext)) {
      if (/\.d\.[cm]?ts$/i.test(file.path)) {
        continue;
      }
      assertValidMerchantAssetLiterals(
        file.path,
        file.content,
        ext as 'tsx' | 'ts' | 'jsx' | 'js',
        declaredAssetIds
      );
    }
  }

  if (!usesTailwind) {
    return { normalizedCssByPath, tailwindCss: null };
  }

  const workerManifest = toWorkerStorefrontManifest({
    manifest,
    merchantSlug: 'tailwind-candidate',
    mode: 'full-code',
  });
  const compiled = await compileStorefrontTailwindCss(workerManifest);
  return { normalizedCssByPath, tailwindCss: compiled.css };
}

export function compileExperienceWorkerRelease(
  input: ExperienceWorkerCompileInput
): Promise<CompiledStorefrontRelease> {
  const parsed = parseExperienceManifest(input.manifest);
  const assetIdAliases = buildManifestAssetAliasTable(parsed.assets);
  return compileStorefrontWorker(toWorkerStorefrontManifest(input), {
    entryOverlaySource: buildBridgeEntryAdapterSource(parsed.routes),
    ...(Object.keys(assetIdAliases).length > 0 ? { assetIdAliases } : {}),
  });
}
