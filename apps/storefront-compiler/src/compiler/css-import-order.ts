import path from 'node:path';
import { build } from 'esbuild';
import type { WorkerStorefrontManifest } from '../schemas/worker-manifest';
import { COMPILER_ROOT } from './closed-graph-plugin';

const VIRTUAL_RESOLVE_SUFFIXES = [
  '',
  '.tsx',
  '.ts',
  '.jsx',
  '.js',
  '.css',
  '/index.tsx',
  '/index.ts',
  '/index.jsx',
  '/index.js',
] as const;

/**
 * Walks the merchant source graph from `manifest.entry` using esbuild's AST
 * metafile so CSS imports are returned in exact module-evaluation order.
 */
export async function resolveEntryCssImportOrder(
  manifest: WorkerStorefrontManifest
): Promise<string[]> {
  const virtualFiles = new Map(manifest.files.map((f) => [f.path, f.content]));
  if (!virtualFiles.has(manifest.entry)) return [];

  try {
    const result = await build({
      entryPoints: [manifest.entry],
      absWorkingDir: COMPILER_ROOT,
      bundle: true,
      treeShaking: false,
      write: false,
      metafile: true,
      format: 'esm',
      jsx: 'automatic',
      logLevel: 'silent',
      plugins: [
        {
          name: 'css-import-order-probe',
          setup(buildCtx) {
            buildCtx.onResolve({ filter: /.*/ }, (args) => {
              if (args.kind === 'entry-point') {
                return {
                  path: args.path,
                  namespace: 'source',
                  sideEffects: true,
                };
              }
              if (args.namespace === 'source' && args.path.startsWith('.')) {
                const normalized = path.posix.normalize(
                  path.posix.join(path.posix.dirname(args.importer), args.path)
                );
                if (
                  !normalized.startsWith('../') &&
                  !normalized.startsWith('/')
                ) {
                  const matched = VIRTUAL_RESOLVE_SUFFIXES.map(
                    (s) => `${normalized}${s}`
                  ).find((candidate) => virtualFiles.has(candidate));
                  if (matched) {
                    return {
                      path: matched,
                      namespace: 'source',
                      sideEffects: true,
                    };
                  }
                }
              }
              return { path: args.path, external: true };
            });
            buildCtx.onLoad({ filter: /.*/, namespace: 'source' }, (args) => {
              const contents = virtualFiles.get(args.path);
              if (contents === undefined) {
                return { contents: '', loader: 'js' };
              }
              if (args.path.endsWith('.css')) {
                return { contents: '', loader: 'js' };
              }
              const ext = path.posix.extname(args.path).slice(1);
              if (
                ext === 'tsx' ||
                ext === 'ts' ||
                ext === 'jsx' ||
                ext === 'js'
              ) {
                return { contents, loader: ext };
              }
              return { contents: '', loader: 'js' };
            });
          },
        },
      ],
    });

    const inputs = result.metafile?.inputs ?? {};
    const orderedCss: string[] = [];
    const seenModules = new Set<string>();
    const seenCss = new Set<string>();
    const deferredDynamicTargets: string[] = [];

    const recordCss = (relPath: string): void => {
      if (!seenCss.has(relPath)) {
        seenCss.add(relPath);
        orderedCss.push(relPath);
      }
    };

    const visitEager = (inputKey: string): void => {
      if (seenModules.has(inputKey)) return;
      seenModules.add(inputKey);
      const record = inputs[inputKey];
      if (!record) return;
      for (const imp of record.imports) {
        if (!imp.path.startsWith('source:')) continue;
        if (imp.kind === 'dynamic-import') {
          deferredDynamicTargets.push(imp.path);
          continue;
        }
        const relPath = imp.path.slice('source:'.length);
        if (relPath.endsWith('.css')) recordCss(relPath);
        else visitEager(imp.path);
      }
    };

    visitEager(`source:${manifest.entry}`);
    while (deferredDynamicTargets.length > 0) {
      const nextTarget = deferredDynamicTargets.shift();
      if (!nextTarget) continue;
      const relPath = nextTarget.slice('source:'.length);
      if (relPath.endsWith('.css')) recordCss(relPath);
      else visitEager(nextTarget);
    }
    return orderedCss;
  } catch {
    return [];
  }
}
