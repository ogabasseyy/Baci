import { z } from 'zod';
import {
  validateComposablePublishedRoute,
  validateRouteViewShape,
} from './composable-route-guard';
import {
  cssColorTokenSchema,
  RESERVED_ROUTE_PARAM_NAMES,
} from './css-color-token';
import { validateManifestHostOrigin } from './manifest-host-origin-guard';
import {
  type CspAllowlist,
  cspAllowlistSchema,
  hostOriginSchema,
  httpsOriginSchema,
  previewOriginSchema,
} from './origin-schemas';

export {
  type CspGovernanceSummary,
  PLATFORM_VETTED_CSP_BY_DIRECTIVE,
  summarizeCspGovernance,
} from '../compiler/csp-header';
export {
  type CspAllowlist,
  cspAllowlistSchema,
  cssColorTokenSchema,
  hostOriginSchema,
  httpsOriginSchema,
  previewOriginSchema,
};

const utf8ByteLength = (value: string): number =>
  new TextEncoder().encode(value).length;

/**
 * Source, bundle, and runsc compile-sandbox budgets (paired with oci-policy.ts:
 * 2048 MiB memory/swap cap, 1 vCPU quota, 60s hard wall-clock deadline, 26 MiB JSON wire cap).
 */
export const WORKER_COMPILER_LIMITS = {
  maxFiles: 128,
  maxFileBytes: 512 * 1024,
  maxTotalSourceBytes: 4 * 1024 * 1024,
  maxJsonWireBytes: 26 * 1024 * 1024,
  maxCompileWallClockMs: 60_000,
  maxCompileMemoryMiB: 2048,
  maxRoutes: 128,
  maxAssets: 128,
  maxCspOriginsPerDirective: 16,
  maxWorkerGzipBytes: 1024 * 1024,
  maxClientGzipBytes: 150 * 1024,
  maxCssRawBytes: 256 * 1024,
  maxCssGzipBytes: 50 * 1024,
} as const;

export const ALLOWED_STOREFRONT_PACKAGES = [
  'react',
  'react-dom',
  '@baci/experience-sdk',
  '@baci/shared',
  'framer-motion',
] as const;
export type AllowedStorefrontPackage =
  (typeof ALLOWED_STOREFRONT_PACKAGES)[number];

export const relativeSourcePathSchema = z
  .string()
  .min(1)
  .max(240)
  .refine(
    (filePath) =>
      !filePath.startsWith('/') &&
      !filePath.startsWith('__baci_') &&
      !/[\\%:\0]/.test(filePath) &&
      filePath
        .split('/')
        .every(
          (segment) =>
            segment !== '' &&
            segment !== '.' &&
            segment !== '..' &&
            !segment.startsWith('__baci_')
        ) &&
      /^[a-zA-Z0-9_./-]+$/.test(filePath) &&
      /\.(?:tsx|ts|jsx|js|css)$/.test(filePath),
    'Unsafe or unsupported storefront source path'
  );

export const storefrontRouteViewSchema = z.enum([
  'home',
  'collection',
  'product',
  'search',
  'cart',
  'editorial',
]);

export type StorefrontRouteView = z.infer<typeof storefrontRouteViewSchema>;

export function isValidStorefrontRoutePath(p: string): boolean {
  if (typeof p !== 'string' || p.length === 0 || p.length > 240) return false;
  if (!/^\/(?:[a-zA-Z0-9_.:\-[\]/]*)$/.test(p)) return false;
  if (p.includes('//') || (p !== '/' && p.endsWith('/'))) return false;
  const segs = p.split('/').filter(Boolean);
  if (segs[0]?.toLowerCase() === '_baci') return false;
  return !segs.some((seg) => seg === '.' || seg === '..');
}

export const workerStorefrontManifestSchema = z
  .strictObject({
    format: z.literal('baci.storefront-worker/v1'),
    mode: z.enum(['composable', 'full-code']),
    merchantId: z.string().uuid().optional(),
    merchantSlug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/),
    entry: relativeSourcePathSchema.refine(
      (p) => /\.(?:tsx|ts|jsx|js)$/.test(p) && !/\.d\.[cm]?ts$/i.test(p),
      'Manifest entry must be an executable .tsx, .ts, .jsx, or .js module (not a declaration file)'
    ),
    files: z
      .array(
        z.strictObject({
          path: relativeSourcePathSchema,
          content: z
            .string()
            .refine(
              (content) =>
                utf8ByteLength(content) <= WORKER_COMPILER_LIMITS.maxFileBytes,
              'Source file exceeds 512 KiB per-file budget'
            ),
        })
      )
      .min(1)
      .max(WORKER_COMPILER_LIMITS.maxFiles),
    packages: z
      .array(
        z.strictObject({
          name: z.enum(ALLOWED_STOREFRONT_PACKAGES),
          versionRef: z.literal('platform-pinned'),
        })
      )
      .max(ALLOWED_STOREFRONT_PACKAGES.length)
      .default([]),
    routes: z
      .array(
        z.strictObject({
          path: z
            .string()
            .min(1)
            .max(240)
            .regex(/^\/(?:[a-zA-Z0-9_.:\-[\]/]*)$/)
            .refine(
              (p) =>
                !p.includes('//') &&
                (p === '/' || !p.endsWith('/')) &&
                !p.split('/').some((seg) => seg === '.' || seg === '..'),
              'Route path must not contain repeated or trailing slashes (or dot segments)'
            ),
          view: storefrontRouteViewSchema,
        })
      )
      .min(1)
      .max(WORKER_COMPILER_LIMITS.maxRoutes),
    assets: z
      .array(
        z.strictObject({
          assetId: z
            .string()
            .regex(/^[a-z0-9-]{1,80}$/)
            .refine(
              (id) => !id.startsWith('catalog-product-'),
              'Asset ID prefix "catalog-product-" is reserved for generated catalog product images'
            ),
          alt: z.string().min(1).max(500),
        })
      )
      .max(WORKER_COMPILER_LIMITS.maxAssets)
      .default([]),
    themeTokens: z
      .strictObject({
        primary: cssColorTokenSchema,
        secondary: cssColorTokenSchema,
        accent: cssColorTokenSchema,
      })
      .default({
        primary: 'hsl(222 47% 11%)',
        secondary: 'hsl(210 40% 96%)',
        accent: 'hsl(0 84% 60%)',
      }),
    cspAllowlist: cspAllowlistSchema,
    hostOrigin: hostOriginSchema.optional(),
    previewOrigin: previewOriginSchema.optional(),
  })
  .superRefine((manifest, ctx) => {
    const hostOriginIssue = validateManifestHostOrigin(
      manifest.mode,
      manifest.merchantSlug,
      manifest.hostOrigin
    );
    if (hostOriginIssue) {
      ctx.addIssue({ code: 'custom', message: hostOriginIssue });
    }
    const normalizedPaths = manifest.files.map((file) =>
      file.path.toLowerCase()
    );
    if (new Set(normalizedPaths).size !== normalizedPaths.length) {
      ctx.addIssue({
        code: 'custom',
        message: 'Case-insensitive source path collision detected',
      });
    }
    if (!manifest.files.some((file) => file.path === manifest.entry)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Manifest entry file is missing from files[]',
      });
    }
    const totalBytes = manifest.files.reduce(
      (sum, file) => sum + utf8ByteLength(file.content),
      0
    );
    if (totalBytes > WORKER_COMPILER_LIMITS.maxTotalSourceBytes) {
      ctx.addIssue({
        code: 'custom',
        message: 'Total source payload exceeds 4 MiB Worker profile budget',
      });
    }
    const seenNormalizedRoutes = new Set<string>();
    for (const route of manifest.routes) {
      const segments = route.path.split('/').filter(Boolean);
      if (segments[0]?.toLowerCase() === '_baci') {
        ctx.addIssue({
          code: 'custom',
          message: `Reserved platform route prefix "/_baci" is forbidden in "${route.path}"`,
        });
      }
      const paramNames = new Set<string>();
      let hasDynamic = false;
      const normalizedSegs: string[] = [];

      for (const seg of segments) {
        if (seg.startsWith(':') || seg.startsWith('[') || seg.endsWith(']')) {
          const paramName = seg.startsWith(':')
            ? seg.slice(1)
            : seg.startsWith('[') && seg.endsWith(']')
              ? seg.slice(1, -1)
              : '';
          if (
            !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(paramName) ||
            RESERVED_ROUTE_PARAM_NAMES.has(paramName)
          ) {
            ctx.addIssue({
              code: 'custom',
              message: `Invalid or reserved dynamic route segment "${seg}" in "${route.path}"`,
            });
          } else if (paramNames.has(paramName)) {
            ctx.addIssue({
              code: 'custom',
              message: `Duplicate parameter "${paramName}" in route "${route.path}"`,
            });
          }
          paramNames.add(paramName);
          hasDynamic = true;
          normalizedSegs.push(':');
        } else if (!/^[a-zA-Z0-9_-]+$/.test(seg)) {
          ctx.addIssue({
            code: 'custom',
            message: `Invalid static route segment "${seg}" in "${route.path}"`,
          });
        } else {
          normalizedSegs.push(seg);
        }
      }

      const matcherPattern = `/${normalizedSegs.join('/')}`;
      if (seenNormalizedRoutes.has(matcherPattern)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate normalized route pattern "${matcherPattern}" for "${route.path}"`,
        });
      }
      seenNormalizedRoutes.add(matcherPattern);

      validateRouteViewShape(route, hasDynamic, paramNames, ctx);
      if (manifest.mode === 'composable') {
        validateComposablePublishedRoute(route, ctx);
      }
    }
  });

export type WorkerStorefrontManifest = z.infer<
  typeof workerStorefrontManifestSchema
>;

export function parseWorkerStorefrontManifest(
  input: unknown
): WorkerStorefrontManifest {
  return workerStorefrontManifestSchema.parse(input);
}
