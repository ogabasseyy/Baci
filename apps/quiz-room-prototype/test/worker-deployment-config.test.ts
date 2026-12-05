import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { parseConfigFileTextToJson } from 'typescript';
import { expect, it } from 'vitest';

interface DeploymentConfig {
  name?: string;
  r2_buckets?: {
    binding: string;
    bucket_name: string;
    preview_bucket_name?: string;
  }[];
  queues?: {
    producers?: { binding: string; queue: string }[];
    consumers?: { queue: string; dead_letter_queue?: string }[];
  };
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

  expect(wranglerConfig.env).toBeUndefined();
});

function archiveBucket(config: DeploymentConfig) {
  return config.r2_buckets?.find(
    ({ binding }) => binding === 'QUIZ_ARCHIVE_R2'
  );
}

function attemptQueue(config: DeploymentConfig) {
  const producer = config.queues?.producers?.find(
    ({ binding }) => binding === 'QUIZ_BATCH_QUEUE'
  );
  const consumer = config.queues?.consumers?.find(
    ({ queue }) => queue === producer?.queue
  );
  return [producer?.queue, consumer?.dead_letter_queue];
}

it('pins the dedicated prototype archive and queues', () => {
  expect(archiveBucket(wranglerConfig)?.preview_bucket_name).toBeUndefined();
  expect(archiveBucket(wranglerConfig)?.bucket_name).toBe(
    'baci-quiz-archive-stage1'
  );
  expect(attemptQueue(wranglerConfig)).toEqual([
    'baci-quiz-attempts-stage1',
    'baci-quiz-attempts-stage1-dlq',
  ]);
});
