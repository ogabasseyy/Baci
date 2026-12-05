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

  const usedNamespaceIds = new Set([prototype?.id, prototype?.preview_id]);
  for (const [name, config] of Object.entries(wranglerConfig.env ?? {})) {
    const namespace = quizNamespace(config);
    expect(namespace?.id, name).toMatch(/^[a-f0-9]{32}$/);
    expect(usedNamespaceIds.has(namespace?.id), name).toBe(false);
    usedNamespaceIds.add(namespace?.id);
    expect(namespace?.preview_id, name).toMatch(/^[a-f0-9]{32}$/);
    expect(usedNamespaceIds.has(namespace?.preview_id), name).toBe(false);
    usedNamespaceIds.add(namespace?.preview_id);
  }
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

it('keeps the prototype archive and queues isolated from named environments', () => {
  expect(archiveBucket(wranglerConfig)?.preview_bucket_name).toBeUndefined();
  expect(archiveBucket(wranglerConfig)?.bucket_name).toBe(
    'baci-quiz-archive-stage1'
  );
  expect(attemptQueue(wranglerConfig)).toEqual([
    'baci-quiz-attempts-stage1',
    'baci-quiz-attempts-stage1-dlq',
  ]);

  const usedBuckets = new Set<string | undefined>();
  const usedQueues = new Set<string | undefined>();
  for (const [name, config] of [
    ['prototype', wranglerConfig] as const,
    ...Object.entries(wranglerConfig.env ?? {}),
  ]) {
    const bucket = archiveBucket(config);
    expect(bucket?.bucket_name, name).toBeTruthy();
    if (config !== wranglerConfig) {
      expect(bucket?.preview_bucket_name, name).toBeTruthy();
    }
    for (const bucketName of [
      bucket?.bucket_name,
      bucket?.preview_bucket_name,
    ].filter(Boolean)) {
      expect(usedBuckets.has(bucketName), name).toBe(false);
      usedBuckets.add(bucketName);
    }
    for (const queue of attemptQueue(config)) {
      expect(queue, name).toBeTruthy();
      expect(usedQueues.has(queue), name).toBe(false);
      usedQueues.add(queue);
    }
  }
});
