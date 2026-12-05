import { readFileSync } from 'node:fs';
import { URL } from 'node:url';

import { expect, it } from 'vitest';

interface DeploymentConfig {
  name?: string;
  kv_namespaces?: { binding: string; id?: string; preview_id?: string }[];
}

const wranglerConfig: DeploymentConfig & {
  env?: Record<string, DeploymentConfig>;
} = JSON.parse(
  readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8')
);

function quizNamespace(config: DeploymentConfig) {
  return config.kv_namespaces?.find(
    ({ binding }) => binding === 'QUIZ_EDGE_CONFIG_KV'
  );
}

it('pins the prototype namespace without sharing it with a named environment', () => {
  expect(wranglerConfig.name).toBe('baci-quiz-room-prototype');
  const prototypeId = quizNamespace(wranglerConfig)?.id;
  expect(prototypeId).toMatch(/^[a-f0-9]{32}$/);

  const environmentIds = Object.values(wranglerConfig.env ?? {}).flatMap(
    (config) => {
      const namespace = quizNamespace(config);
      return [namespace?.id, namespace?.preview_id];
    }
  );
  expect(environmentIds).not.toContain(prototypeId);
});
