import path from 'node:path';
import type { ExperienceManifest } from '@baci/shared/experience';
import {
  ALLOWED_STOREFRONT_PACKAGES,
  type AllowedStorefrontPackage,
  assertValidMerchantAssetLiterals,
  BANNED_MERCHANT_SUBPATH_SPECIFIERS,
  type CompiledStorefrontRelease,
  type CspAllowlist,
  compileStorefrontTailwindCss,
  compileStorefrontWorker,
  isProhibitedImportSpecifier,
  validateAndNormalizeMerchantCss,
  type WorkerStorefrontManifest,
} from '@baci/storefront-compiler';
import { parseExperienceManifest } from '../../src/schemas/experience-manifest';

const TAILWIND_IMPORT_RE =
  /@import\s+(?:url\(\s*(?:['"]tailwindcss(?:\/[^'"]*)?['"]|tailwindcss(?:\/[^\s)]*)?)\s*\)|['"]tailwindcss(?:\/[^'"]*)?['"])/i;

export interface ExperienceWorkerCompileInput {
  manifest: ExperienceManifest;
  merchantSlug: string;
  mode?: 'composable' | 'full-code';
  hostOrigin?: string;
  previewOrigin?: string;
  cspAllowlist?: CspAllowlist;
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

function buildBridgeEntryAdapterSource(
  entryPath: string,
  originalRoutes: ReadonlyArray<{
    path: string;
    view: ExperienceManifest['routes'][number]['view'];
  }>
): string {
  const normalizedImport = `./${entryPath}`;
  return `import { matchCategorizedStorefrontProductAlias, matchStorefrontRoute } from '@baci/experience-sdk';
import Entry from ${JSON.stringify(normalizedImport)};
const ORIGINAL_ROUTES = ${JSON.stringify(originalRoutes)} as const;
function BaciBridgeEntryAdapter(props: Record<string, unknown>) {
  const detailObj = props.productDetail && typeof props.productDetail === 'object' ? (props.productDetail as Record<string, unknown>) : null;
  const products =
    Array.isArray(props.products) && props.products.length > 0
      ? props.products
      : detailObj
        ? [detailObj]
        : [];
  const rev = typeof props.publicDataRevision === 'string' ? props.publicDataRevision : '0';
  const canonicalPath = typeof props.pathname === 'string' ? props.pathname : '/';
  const routePath = canonicalPath.split(/[?#]/)[0] || '/';
  const detailSlug = detailObj && typeof detailObj.slug === 'string' ? detailObj.slug : undefined;
  const matchedParams =
    matchStorefrontRoute(routePath, ORIGINAL_ROUTES)?.params ??
    (props.view === 'product'
      ? matchCategorizedStorefrontProductAlias(routePath, ORIGINAL_ROUTES, detailSlug)?.params
      : undefined) ??
    {};
  const route = props.route ?? {
    epoch: 1,
    routeId: typeof props.view === 'string' ? props.view : 'home',
    canonicalPath,
    params: {
      ...matchedParams,
      ...(props.params && typeof props.params === 'object' ? (props.params as Record<string, string>) : {}),
    },
    publicDataRevision: rev,
  };
  const catalog = props.catalog ?? {
    revision: rev,
    products: products.map((raw) => {
      const p = (raw ?? {}) as Record<string, unknown>;
      return {
        ...p,
        currency: typeof p.currency === 'string' ? p.currency : 'NGN',
        image: typeof p.image === 'string' ? { assetId: p.image, alt: String(p.name ?? '') } : (p.image ?? null),
        variants: Array.isArray(p.variants) ? p.variants : [],
      };
    }),
  };
  const Comp = Entry as unknown as (p: Record<string, unknown>) => JSX.Element;
  return <Comp {...props} route={route} catalog={catalog} />;
}
if (Entry && (typeof Entry === 'object' || typeof Entry === 'function') && 'storefrontManifest' in Entry) {
  (BaciBridgeEntryAdapter as unknown as Record<string, unknown>).storefrontManifest = (Entry as unknown as Record<string, unknown>).storefrontManifest;
}
export default BaciBridgeEntryAdapter;
`;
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

  const files = parsed.files.map((file) => ({
    path: file.path,
    content: file.content,
  }));

  return {
    format: 'baci.storefront-worker/v1',
    mode,
    merchantSlug: input.merchantSlug,
    entry: parsed.entry,
    files,
    packages,
    routes: parsed.routes.map((route) => ({
      path:
        mode === 'composable'
          ? normalizeComposableRoutePath(route.path, route.view)
          : route.path,
      view: route.view,
    })),
    assets: parsed.assets.map((asset) => ({
      assetId: asset.assetId,
      alt: asset.alt || asset.assetId,
    })),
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
  return compileStorefrontWorker(toWorkerStorefrontManifest(input), {
    entryOverlaySource: buildBridgeEntryAdapterSource(
      '__baci_prebundled_app__.js',
      parsed.routes
    ),
  });
}
