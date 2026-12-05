import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { IMEI_DOCUMENT_CACHE_POLICY } from '../src/config/imei-document-cache-policy';

// A single nonempty Supabase session cookie, including a chunked cookie.
// This is only a cache hint. The application still authenticates the session.
const SESSION_COOKIE =
  '(?:^|;[ \\t]*)(?:supabase-auth-token(?:\\.[0-9]+)?|sb-[^=; \\t]*auth-token(?:\\.[0-9]+)?)=[^; \\t]';
const RULE_NAME = 'Ogabassey IMEI session';
const bypassRule = {
  name: RULE_NAME,
  hasAll: [
    { type: 'request.header', key: 'cookie', value: { re: SESSION_COOKIE } },
    {
      type: 'cache.response.header',
      key: 'x-matched-path',
      value: {
        inc: [...IMEI_DOCUMENT_CACHE_POLICY.paths].map(
          (path) => `/${IMEI_DOCUMENT_CACHE_POLICY.hostname}${path}`
        ),
      },
    },
  ] as const,
};

export function withImeiVercelPrerenderBypass(config: Record<string, unknown>) {
  if (config.version !== 3) {
    throw new Error('IMEI bypass requires Vercel Build Output API version 3');
  }
  const existing = config.afterCacheBypass ?? [];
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
  if (otherRules.length >= 3) {
    throw new Error('Vercel permits up to three afterCacheBypass rules');
  }
  return { ...config, afterCacheBypass: [bypassRule, ...otherRules] as const };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const configPath = process.argv[2];
  if (!configPath) {
    throw new Error('Pass the generated Vercel output config.json path');
  }
  const absoluteConfigPath = resolve(configPath);
  const config = JSON.parse(readFileSync(absoluteConfigPath, 'utf8'));
  const updated = withImeiVercelPrerenderBypass(config);
  writeFileSync(absoluteConfigPath, `${JSON.stringify(updated, null, 2)}\n`);
  console.log(
    `Configured ${updated.afterCacheBypass.length} prerender bypass rule(s) in ${absoluteConfigPath}`
  );
}
