import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { IMEI_DOCUMENT_CACHE_POLICY } from '../src/config/imei-document-cache-policy';

// Match canonical Supabase session cookies and numeric chunks. The application
// still handles broader legacy cookie names and performs authentication.
const SESSION_COOKIE =
  '(?:^|;[ \\t]*)(?:supabase-auth-token(?:\\.[0-9]+)?|sb-[^=; \\t]*auth-token(?:\\.[0-9]+)?)=[^; \\t]';
const RULE_NAME = 'Ogabassey IMEI session';
const matchedPaths = [...IMEI_DOCUMENT_CACHE_POLICY.paths].map(
  (path) => `/${IMEI_DOCUMENT_CACHE_POLICY.hostname}${path}`
);
const bypassRule = {
  name: RULE_NAME,
  hasAll: [
    { type: 'request.header', key: 'cookie', value: { re: SESSION_COOKIE } },
    {
      type: 'cache.response.header',
      key: 'x-matched-path',
      value: {
        re: `^(?:${matchedPaths.map(RegExp.escape).join('|')})$`,
      },
    },
  ] as const,
};

export function withImeiVercelPrerenderBypass<
  Config extends Record<string, unknown>,
>(config: Config) {
  if (config.version !== 3) {
    throw new Error('IMEI bypass requires Vercel Build Output API version 3');
  }
  const { afterCacheBypass, ...remaining } = config;
  const existing = afterCacheBypass ?? [];
  if (!Array.isArray(existing)) {
    throw new Error('Vercel afterCacheBypass must be an array');
  }
  const otherRules = (existing as unknown[]).filter(
    (rule) =>
      !(
        rule &&
        typeof rule === 'object' &&
        'name' in rule &&
        rule.name === RULE_NAME
      )
  );
  // https://vercel.com/docs/build-output-api/configuration#aftercachebypass
  if (otherRules.length >= 3) {
    throw new Error('Vercel permits up to three afterCacheBypass rules');
  }
  return {
    ...remaining,
    afterCacheBypass: [bypassRule, ...otherRules] as const,
  };
}

export async function verifyImeiVercelPrerenderBypass(fetchDocument = fetch) {
  const { hostname, paths } = IMEI_DOCUMENT_CACHE_POLICY;
  const documentHeaders = {
    accept: 'text/html',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
  };
  for (const path of paths) {
    const read = async (headers: Record<string, string>) => {
      const response = await fetchDocument(`https://${hostname}${path}`, {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      await response.arrayBuffer();
      if (response.status !== 200) {
        throw new Error(`${path}: expected HTTP 200, got ${response.status}`);
      }
      return response.headers;
    };

    let cloudflare: string | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      cloudflare = (await read(documentHeaders)).get('cf-cache-status');
      if (cloudflare === 'HIT') break;
    }
    if (cloudflare !== 'HIT') {
      throw new Error(
        `${path}: anonymous Cloudflare ${cloudflare}, expected HIT`
      );
    }

    const sessionHeaders = {
      ...documentHeaders,
      cookie: 'sb-baci-cache-probe-auth-token.0=synthetic',
    };
    let signed = await read(sessionHeaders);
    // A cold prerender in this Vercel region follows the normal miss flow.
    if (
      ['MISS', 'STALE', 'PRERENDER'].includes(
        signed.get('x-vercel-cache') ?? ''
      )
    ) {
      signed = await read(sessionHeaders);
    }
    const signedCloudflare = signed.get('cf-cache-status');
    const vercel = signed.get('x-vercel-cache');
    const cacheControl = signed.get('cache-control') ?? '';
    if (
      (signedCloudflare !== 'DYNAMIC' && signedCloudflare !== 'BYPASS') ||
      vercel !== 'BYPASS' ||
      !cacheControl.includes('private') ||
      !cacheControl.includes('no-store')
    ) {
      throw new Error(
        `${path}: session cookie returned Cloudflare ${signedCloudflare}, Vercel ${vercel}, Cache-Control ${cacheControl}`
      );
    }
    console.log(
      `${path}: anonymous Cloudflare HIT; session Cloudflare ${signedCloudflare}, Vercel BYPASS`
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const configPath = process.argv[2];
  if (configPath === '--verify-production') {
    verifyImeiVercelPrerenderBypass().catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
  } else if (!configPath) {
    throw new Error('Pass the generated Vercel output config.json path');
  } else {
    const absoluteConfigPath = resolve(configPath);
    const config = JSON.parse(readFileSync(absoluteConfigPath, 'utf8'));
    const updated = withImeiVercelPrerenderBypass(config);
    writeFileSync(absoluteConfigPath, `${JSON.stringify(updated, null, 2)}\n`);
    const persisted = JSON.parse(readFileSync(absoluteConfigPath, 'utf8'));
    if (!isDeepStrictEqual(persisted.afterCacheBypass?.[0], bypassRule)) {
      throw new Error(`IMEI bypass rule missing from ${absoluteConfigPath}`);
    }
    console.log(
      `Configured ${updated.afterCacheBypass.length} prerender bypass rule(s) in ${absoluteConfigPath}`
    );
  }
}
