import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { expect, it } from 'vitest';
import { unstable_readConfig } from 'wrangler';

interface DeploymentConfig {
  name?: string;
  definedEnvironments: string[];
  durable_objects?: { bindings: { name: string; class_name: string }[] };
  migrations?: { tag: string; new_sqlite_classes?: string[] }[];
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
const wranglerConfig: DeploymentConfig = unstable_readConfig({
  config: fileURLToPath(configUrl),
});

function quizNamespace(config: DeploymentConfig) {
  return config.kv_namespaces?.find(
    ({ binding }) => binding === 'QUIZ_EDGE_CONFIG_KV'
  );
}

it('pins separate prototype deployment and preview namespaces', () => {
  expect(wranglerConfig.name).toBe('baci-quiz-room-prototype');
  const prototype = quizNamespace(wranglerConfig);
  expect(prototype?.id).toMatch(/^[a-f0-9]{32}$/);
  expect(prototype?.preview_id).toMatch(/^[a-f0-9]{32}$/);
  expect(prototype?.preview_id).not.toBe(prototype?.id);

  expect(wranglerConfig.definedEnvironments).toEqual([]);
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

it('keeps the required Durable Object namespaces and migration history', () => {
  const bindings = wranglerConfig.durable_objects?.bindings ?? [];
  const migrations = wranglerConfig.migrations ?? [];
  expect(bindings).toEqual(
    expect.arrayContaining([
      { name: 'QUIZ_ROOM', class_name: 'QuizRoomDO' },
      { name: 'EVENT_COORDINATOR', class_name: 'EventCoordinatorDO' },
      { name: 'QUIZ_READ_REPLICA', class_name: 'QuizReadReplicaDO' },
      {
        name: 'QUIZ_PUBLISHED_RANK_REPLICA',
        class_name: 'PublishedRankReplicaDO',
      },
    ])
  );
  expect(migrations.slice(0, 4).map(({ tag }) => tag)).toEqual([
    'v1',
    'v2-edge-admission',
    'v3-quiz-read-replicas',
    'v4-published-rank-replicas',
  ]);
  const migratedClasses = new Set(
    migrations.flatMap(({ new_sqlite_classes }) => new_sqlite_classes ?? [])
  );
  for (const { name, class_name } of bindings) {
    expect(migratedClasses.has(class_name), name).toBe(true);
  }
});

it('reserves prototype resources across checked-in Wrangler descriptors', () => {
  const repository = new URL('../../../', import.meta.url);
  const descriptors = execFileSync(
    'git',
    [
      'ls-files',
      '-z',
      '--',
      '*wrangler*.json',
      '*wrangler*.jsonc',
      '*wrangler*.toml',
    ],
    { cwd: repository, encoding: 'utf8' }
  )
    .split('\0')
    .filter(Boolean);
  const prototypePath = 'apps/quiz-room-prototype/wrangler.jsonc';
  expect(descriptors).toContain(prototypePath);
  const namespace = quizNamespace(wranglerConfig);
  const resources = [
    wranglerConfig.name,
    namespace?.id,
    namespace?.preview_id,
    archiveBucket(wranglerConfig)?.bucket_name,
    ...attemptQueue(wranglerConfig),
  ];
  for (const descriptor of descriptors.filter(
    (path) => path !== prototypePath
  )) {
    const contents = readFileSync(new URL(descriptor, repository), 'utf8');
    for (const resource of resources) {
      expect(resource).toBeTruthy();
      expect(contents.includes(resource ?? ''), descriptor).toBe(false);
    }
  }
});
