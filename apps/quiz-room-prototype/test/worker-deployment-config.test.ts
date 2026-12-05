import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { parseConfigFileTextToJson } from 'typescript';
import { expect, it } from 'vitest';

interface DeploymentConfig {
  name?: string;
  kv_namespaces?: { binding: string; id?: string; preview_id?: string }[];
}

const configUrl = new URL('../wrangler.jsonc', import.meta.url);
const parsed = parseConfigFileTextToJson(
  'wrangler.jsonc',
  readFileSync(configUrl, 'utf8')
);
const wranglerConfig: DeploymentConfig & {
  env?: Record<string, DeploymentConfig>;
} = parsed.config;

function quizNamespace(config: DeploymentConfig) {
  return config.kv_namespaces?.find(
    ({ binding }) => binding === 'QUIZ_EDGE_CONFIG_KV'
  );
}

it('pins separate prototype deployment and preview namespaces', () => {
  expect(parsed.error).toBeUndefined();
  expect(wranglerConfig.name).toBe('baci-quiz-room-prototype');
  const prototype = quizNamespace(wranglerConfig);
  expect(prototype?.id).toMatch(/^[a-f0-9]{32}$/);
  expect(prototype?.preview_id).toMatch(/^[a-f0-9]{32}$/);
  expect(prototype?.preview_id).not.toBe(prototype?.id);

  const usedNamespaceIds = new Set([prototype?.id, prototype?.preview_id]);
  for (const [name, config] of Object.entries(wranglerConfig.env ?? {})) {
    const namespace = quizNamespace(config);
    expect(namespace?.id, name).toMatch(/^[a-f0-9]{32}$/);
    expect(usedNamespaceIds.has(namespace?.id), name).toBe(false);
    usedNamespaceIds.add(namespace?.id);
    if (namespace?.preview_id) {
      expect(namespace.preview_id, name).toMatch(/^[a-f0-9]{32}$/);
      expect(usedNamespaceIds.has(namespace.preview_id), name).toBe(false);
      usedNamespaceIds.add(namespace.preview_id);
    }
  }
});
