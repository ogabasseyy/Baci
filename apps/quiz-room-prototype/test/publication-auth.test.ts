import { describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));
const { default: worker } = await import('../src/index');
const publicationKey = 'a'.repeat(64);
const namespace = {
  idFromName: (name: string) => name,
  get: () => ({ fetch: async () => Response.json({ ok: true, cursor: null }) }),
};
function invoke(
  path: string,
  method: string,
  secret = publicationKey,
  configured = publicationKey
) {
  return worker.fetch(
    new Request(`https://edge.test/api/quiz/${path}`, {
      method,
      headers: { Authorization: `Bearer ${secret}` },
      ...(method === 'POST' ? { body: '{}' } : {}),
    }),
    {
      QUIZ_INTERNAL_COORDINATOR_SECRET: 'coordinator',
      QUIZ_EDGE_PUBLICATION_SECRET: configured,
      EVENT_COORDINATOR: namespace,
      RESULT_SHARD: namespace,
    } as never
  );
}

describe('VPS quiz publisher authority', () => {
  it.each([
    ['admin/sync-cursor?key=auto_publish', 'GET', 200],
    ['admin/sync-cursor?key=auto_publish', 'POST', 400],
    ['admin/materialize-shards?eventId=id', 'GET', 200],
    ['admin/materialize-shards', 'POST', 400],
    ['admin/events-snapshot', 'POST', 400],
    ['admin/privacy-state', 'POST', 400],
  ] as const)('permits publication at %s %s and keeps payload validation', async (path, method, status) => {
    expect((await invoke(path, method)).status).toBe(status);
    expect((await invoke(path, method, 'wrong')).status).toBe(403);
  });
  it.each([
    'admin/init-rooms',
    'admin/seal-room',
    'admin/control-state',
    'admin/replay-batches',
    'admin/heartbeat',
    'coordinator/freeze',
    'coordinator/sweep',
  ])('cannot access %s', async (path) => {
    expect((await invoke(path, 'POST')).status).toBe(403);
  });
  it('keeps coordinator access and fails closed for an absent or weak publication key', async () => {
    expect(
      (await invoke('admin/sync-cursor', 'GET', 'coordinator', '')).status
    ).toBe(200);
    expect(
      (await invoke('admin/sync-cursor', 'GET', publicationKey, '')).status
    ).toBe(403);
    expect(
      (await invoke('admin/sync-cursor', 'GET', 'weak', 'weak')).status
    ).toBe(403);
  });
});
