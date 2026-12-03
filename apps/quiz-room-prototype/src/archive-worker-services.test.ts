import { afterEach, describe, expect, it, vi } from 'vitest';
import { archiveWorkerServices } from './archive-worker-services';

const bindings = {
  QUIZ_ARCHIVE_R2: {} as R2Bucket,
  QUIZ_ARCHIVE_SIGNING_SECRET: 'archive-key',
  QUIZ_BATCH_WORKER_JWT: 'worker-role-token',
  SUPABASE_URL: 'https://supabase.test',
};
const getShard = vi.fn();

afterEach(() => vi.unstubAllGlobals());

describe('archive settlement RPC credentials', () => {
  it.each([undefined, '  '])('requires a gateway key (%j)', (key) => {
    expect(() =>
      archiveWorkerServices(
        { ...bindings, SUPABASE_ANON_KEY: key },
        1,
        getShard
      )
    ).toThrow('SUPABASE_ANON_KEY');
  });

  it('uses the gateway key and the worker role token in their own headers', async () => {
    const fetch = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', fetch);
    const services = archiveWorkerServices(
      { ...bindings, SUPABASE_ANON_KEY: 'project-anon-key' },
      1,
      getShard
    );

    await services.rpc('record_quiz_room_archive_v2', {});
    expect(fetch).toHaveBeenCalledWith(
      new URL('https://supabase.test/rest/v1/rpc/record_quiz_room_archive_v2'),
      expect.objectContaining({
        headers: expect.objectContaining({
          apikey: 'project-anon-key',
          Authorization: 'Bearer worker-role-token',
        }),
      })
    );
  });
});

it('rejects oversized archive objects before reading their text', async () => {
  const text = vi.fn(async () => 'unread');
  const services = archiveWorkerServices(
    {
      ...bindings,
      SUPABASE_ANON_KEY: 'project-anon-key',
      QUIZ_ARCHIVE_R2: {
        get: async () => ({ size: 10 * 1024 * 1024, text }),
      } as unknown as R2Bucket,
    },
    1,
    getShard
  );

  await expect(services.read('sealed-part')).rejects.toThrow(/size limit/);
  expect(text).not.toHaveBeenCalled();
});
