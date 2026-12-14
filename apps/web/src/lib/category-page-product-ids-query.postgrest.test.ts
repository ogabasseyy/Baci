import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import {
  createServer as createHttpServer,
  request as httpRequest,
} from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import type { getPublicSupabaseClient } from '@/lib/public-supabase-client';
import {
  buildCategoryPageProductIdsQuery,
  buildLegacyCategoryOrFilter,
  extractCategoryPageProductIds,
} from './category-page-product-ids-query';

const postgrestBin = spawnSync('which', ['postgrest'], {
  encoding: 'utf8',
}).stdout.trim();
const pgConfigResult = spawnSync('pg_config', ['--bindir'], {
  encoding: 'utf8',
});
const pgBinDir =
  process.env.PG_BIN ||
  (pgConfigResult.status === 0 ? pgConfigResult.stdout.trim() : '');
const hasPostgresBinaries = Boolean(
  pgBinDir &&
    existsSync(join(pgBinDir, 'initdb')) &&
    existsSync(join(pgBinDir, 'pg_ctl')) &&
    existsSync(join(pgBinDir, 'psql')) &&
    process.getuid?.() !== 0
);
const hasRealPostgrestStack = Boolean(postgrestBin && hasPostgresBinaries);

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = server.address() as { port: number };
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/**
 * Unquotes a PostgREST v16 double-quoted filter operand (`"..."`) using
 * PostgREST's `pQuotedValue` grammar (`\"` -> `"`, `\\` -> `\`, `\x` -> `\x`).
 */
function parsePostgrestDoubleQuotedOperand(orFilter: string): {
  operator: 'ilike' | 'imatch';
  operand: string;
} {
  const match = /^category\.(ilike|imatch)\."((?:\\.|[^"\\])*)"/.exec(orFilter);
  if (!match) {
    throw new Error(`Unexpected PostgREST .or() clause: ${orFilter}`);
  }
  const operator = match[1] as 'ilike' | 'imatch';
  const rawQuoted = match[2] ?? '';
  let operand = '';
  for (let i = 0; i < rawQuoted.length; i += 1) {
    const ch = rawQuoted[i];
    if (ch === '\\' && i + 1 < rawQuoted.length) {
      const next = rawQuoted[i + 1];
      if (next === '"' || next === '\\') {
        operand += next;
        i += 1;
        continue;
      }
    }
    operand += ch;
  }
  return { operator, operand };
}

describe('category-page-product-ids-query PostgREST & PostgreSQL escaping', () => {
  it('produces SQL ILIKE / POSIX ~* operands after PostgREST double-quote unescaping that preserve literal %, _, \\, ", and *', () => {
    const cotton = parsePostgrestDoubleQuotedOperand(
      buildLegacyCategoryOrFilter('100% "Cotton":_Wear\\Pro()')
    );
    expect(cotton).toEqual({
      operator: 'ilike',
      operand: '%100\\% "Cotton":\\_Wear\\\\Pro()%',
    });

    const star = parsePostgrestDoubleQuotedOperand(
      buildLegacyCategoryOrFilter('Phones * "100%"_AC\\DC (Pro)')
    );
    expect(star).toEqual({
      operator: 'imatch',
      operand: 'Phones \\* "100%"_AC\\\\DC \\(Pro\\)',
    });
  });

  it.runIf(hasRealPostgrestStack)(
    'executes buildCategoryPageProductIdsQuery against real PostgREST + PostgreSQL for literal %, _, \\, ", *, and fail-closed /*',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'baci-cat-postgrest-'));
      const pgPort = await freePort();
      const apiPort = await freePort();
      const proxyPort = await freePort();
      const jwtSecret = 'synthetic-local-postgrest-jwt-secret-1234567890';
      const b64 = (value: unknown) =>
        Buffer.from(JSON.stringify(value)).toString('base64url');
      const unsigned = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({
        role: 'anon',
        exp: Math.floor(Date.now() / 1000) + 300,
      })}`;
      const anonJwt = `${unsigned}.${createHmac('sha256', jwtSecret)
        .update(unsigned)
        .digest('base64url')}`;
      const runPg = (name: string, args: string[], input?: string) =>
        execFileSync(join(pgBinDir, name), args, {
          input,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      const conn = [
        '-h',
        '127.0.0.1',
        '-p',
        String(pgPort),
        '-U',
        'postgres',
        '-d',
        'postgres',
        '-v',
        'ON_ERROR_STOP=1',
      ];
      let pgStarted = false;
      let api: ReturnType<typeof spawn> | undefined;
      let proxy: ReturnType<typeof createHttpServer> | undefined;

      try {
        runPg('initdb', [
          '-D',
          join(dir, 'data'),
          '-A',
          'trust',
          '--no-locale',
          '-U',
          'postgres',
        ]);
        appendFileSync(
          join(dir, 'data', 'postgresql.conf'),
          "\nunix_socket_directories = '/dev/null'\n"
        );
        runPg('pg_ctl', [
          '-D',
          join(dir, 'data'),
          '-l',
          join(dir, 'postgres.log'),
          '-o',
          `-k '' -h 127.0.0.1 -p ${pgPort}`,
          '-w',
          'start',
        ]);
        pgStarted = true;
        runPg(
          'psql',
          conn,
          `
          CREATE ROLE anon NOLOGIN;
          CREATE ROLE authenticator LOGIN NOINHERIT;
          GRANT anon TO authenticator;
          GRANT USAGE ON SCHEMA public TO anon;
          CREATE TABLE public.products (
            id text PRIMARY KEY,
            merchant_id text NOT NULL,
            status text NOT NULL,
            category text,
            brand text,
            name text,
            created_at timestamptz NOT NULL DEFAULT now()
          );
          GRANT SELECT ON public.products TO anon;
          INSERT INTO public.products (id, merchant_id, status, category, brand, name) VALUES
            ('pct-exact', 'm1', 'active', '100% Cotton', 'Acme', 'Tee'),
            ('pct-decoy', 'm1', 'active', '1000 Cotton', 'Acme', 'Tee'),
            ('pct-bslash-decoy', 'm1', 'active', E'100\\\\Anything Cotton', 'Acme', 'Tee'),
            ('under-exact', 'm1', 'active', 'A_B Cable', 'Acme', 'Cord'),
            ('under-decoy', 'm1', 'active', 'AXB Cable', 'Acme', 'Cord'),
            ('bslash-exact', 'm1', 'active', E'AC\\\\DC Adapter', 'Acme', 'Brick'),
            ('bslash-decoy', 'm1', 'active', 'ACXDC Adapter', 'Acme', 'Brick'),
            ('quote-exact', 'm1', 'active', '27" Monitor', 'Acme', 'Display'),
            ('star-exact', 'm1', 'active', 'Phones * Accessories (Pro)', 'Acme', 'Kit'),
            ('star-decoy', 'm1', 'active', 'Phones & Accessories (Pro)', 'Acme', 'Kit'),
            ('other-tenant', 'm2', 'active', '100% Cotton', 'Acme', 'Tee'),
            ('draft-row', 'm1', 'draft', '100% Cotton', 'Acme', 'Tee');
          `
        );

        api = spawn(postgrestBin, [], {
          env: {
            ...process.env,
            PGRST_DB_URI: `postgresql://authenticator@127.0.0.1:${pgPort}/postgres`,
            PGRST_DB_SCHEMAS: 'public',
            PGRST_DB_ANON_ROLE: 'anon',
            PGRST_JWT_SECRET: jwtSecret,
            PGRST_SERVER_HOST: '127.0.0.1',
            PGRST_SERVER_PORT: String(apiPort),
          },
          stdio: 'ignore',
        });
        let ready = false;
        for (let attempt = 0; attempt < 40; attempt += 1) {
          try {
            await fetch(`http://127.0.0.1:${apiPort}`);
            ready = true;
            break;
          } catch {
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
        }
        expect(ready).toBe(true);

        proxy = createHttpServer((req, res) => {
          const url = req.url ?? '/';
          const path = url.startsWith('/rest/v1') ? url.slice(8) || '/' : url;
          const upstream = httpRequest(
            {
              hostname: '127.0.0.1',
              port: apiPort,
              path,
              method: req.method,
              headers: req.headers,
            },
            (upRes) => {
              res.writeHead(upRes.statusCode ?? 500, upRes.headers);
              upRes.pipe(res);
            }
          );
          req.pipe(upstream);
        });
        await new Promise<void>((resolve) =>
          proxy?.listen(proxyPort, '127.0.0.1', () => resolve())
        );

        const supabase = createClient(
          `http://127.0.0.1:${proxyPort}`,
          anonJwt,
          { auth: { persistSession: false } }
        ) as unknown as ReturnType<typeof getPublicSupabaseClient>;

        expect(() =>
          buildCategoryPageProductIdsQuery(supabase, 'm1', {
            kind: 'legacy',
            categoryName: '/*',
          })
        ).toThrow(
          'Legacy category search term cannot be empty after sanitization'
        );

        for (const [categoryName, expectedIds] of [
          ['100% Cotton', ['pct-exact']],
          ['A_B', ['under-exact']],
          ['AC\\DC', ['bslash-exact']],
          ['27" Monitor', ['quote-exact']],
          ['Phones * Accessories (Pro)', ['star-exact']],
          ['Phones * "100%"_AC\\DC', []],
        ] as const) {
          const { data, error } = await buildCategoryPageProductIdsQuery(
            supabase,
            'm1',
            { kind: 'legacy', categoryName }
          );
          expect(error).toBeNull();
          expect(extractCategoryPageProductIds(data)).toEqual([...expectedIds]);
        }
      } finally {
        if (proxy) {
          await new Promise<void>((resolve) => proxy?.close(() => resolve()));
        }
        if (api && api.exitCode === null && api.signalCode === null) {
          const exited = new Promise((resolve) => api?.once('exit', resolve));
          api.kill('SIGTERM');
          await exited;
        }
        if (pgStarted) {
          runPg('pg_ctl', [
            '-D',
            join(dir, 'data'),
            '-m',
            'fast',
            '-w',
            'stop',
          ]);
        }
        rmSync(dir, { recursive: true, force: true });
      }
    },
    60_000
  );
});
