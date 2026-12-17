// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fullFixture } from '../lib/brilstash/full/fixture';
import { refreshBrilStash } from './refresh-brilstash-full';

const installation = '9bdbc36a-4c31-4cc8-8b95-560755f3b08b';
const digest = 'a'.repeat(64);
const calls: string[] = [];
let count = 2;
const chunks: Buffer[] = [];
let uploadId: string | undefined;
let failure = '';
let outcome = 'published';
beforeEach(() => {
  calls.length = 0;
  count = 2;
  chunks.length = 0;
  uploadId = undefined;
  failure = '';
  outcome = 'published';
  vi.stubEnv('GITHUB_ACTIONS', '');
  vi.stubEnv('SUPABASE_ACCESS_TOKEN', 'fixture');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      if (_url.startsWith('https://api.github.com/'))
        return Response.json({ sha: 'changed' });
      const { query, parameters } = JSON.parse(String(init.body));
      calls.push(query);
      if (failure && query.includes(failure))
        return new Response(null, { status: 500 });
      if (query.includes('readiness_ref'))
        if (query.includes('brilstash_rotation') && outcome === 'disabled')
          return Response.json([]);
        else return Response.json([{ digest, readiness_ref: 'fixture' }]);
      if (query.includes('brilstash_candidate_inventory_ok'))
        return Response.json([{ valid: outcome !== 'bad-inventory' }]);
      if (query.includes('brilstash_withdrawals_ok'))
        return Response.json([{ safe: outcome !== 'unsafe' }]);
      if (query.includes('WITH scope') && !query.includes('rotate_brilstash')) {
        expect(parameters).toEqual([installation]);
        return Response.json([
          {
            fingerprint: digest,
            jsonb_build_object: {
              ...fullFixture(count),
              installationId: installation,
            },
          },
        ]);
      }

      if (query.includes('insert into private.brilstash_uploads')) {
        uploadId ??= parameters[0];
        expect(parameters.slice(0, 2)).toEqual([
          uploadId,
          String(Buffer.concat(chunks).length),
        ]);
        chunks.push(Buffer.from(parameters[2], 'base64'));
        if (failure === 'mock-partial-upload' && chunks.length === 2)
          return new Response(null, { status: 500 });
        return Response.json([]);
      }
      if (query.includes('rotate_brilstash')) {
        const bytes = Buffer.concat(chunks);
        expect(JSON.parse(bytes.toString()).products).toHaveLength(count + 7);
        expect(parameters[2]).toBe(
          createHash('sha256').update(bytes).digest('hex')
        );
        expect(parameters).toEqual([
          expect.any(String),
          digest,
          expect.stringMatching(/^[a-f0-9]{64}$/),
          installation,
          digest,
        ]);
        expect(query).toContain('fingerprint=$5');
        return Response.json(outcome === 'drift' ? [] : [{ status: outcome }]);
      }
      expect(query).toContain('delete from private.brilstash_uploads');
      expect(parameters).toEqual([expect.any(String)]);
      return Response.json([{ lo_unlink: 1 }]);
    })
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it('rejects extra arguments before access', async () => {
  await expect(refreshBrilStash(['--publish', 'extra'])).rejects.toThrow();
  expect(calls).toHaveLength(0);
});
it('checks without writing', async () => {
  await refreshBrilStash(['--check']);
  expect(calls).toHaveLength(4);
});
it.each([
  'published',
  'unchanged',
  'deferred',
])('reports %s and cleans up', async (status) => {
  outcome = status;
  await refreshBrilStash(['--publish']);
  expect(console.log).toHaveBeenCalledWith(status);
  expect(calls.at(-1)).toContain('delete from private.brilstash_uploads');
});
it.each([
  'insert into private.brilstash_uploads',
  'rotate_brilstash',
])('cleans up after failed %s', async (step) => {
  failure = step;
  await expect(refreshBrilStash(['--publish'])).rejects.toThrow(
    'Database operation failed'
  );
  expect(calls.at(-1)).toContain('delete from private.brilstash_uploads');
  if (step === 'insert into private.brilstash_uploads')
    expect(calls.join('')).not.toContain('rotate_brilstash');
});

it('skips a disabled installation before exporting', async () => {
  outcome = 'disabled';
  await refreshBrilStash(['--publish']);
  expect(calls).toHaveLength(1);
  expect(console.log).toHaveBeenCalledWith('disabled');
});

it('reassembles multi-chunk uploads and cleans up partial failures', async () => {
  count = 1000;
  await refreshBrilStash(['--publish']);
  expect(chunks.length).toBeGreaterThan(1);
  chunks.length = 0;
  uploadId = undefined;
  failure = 'mock-partial-upload';
  await expect(refreshBrilStash(['--publish'])).rejects.toThrow();
  expect(chunks).toHaveLength(2);
  expect(calls.at(-1)).toContain('delete from private.brilstash_uploads');
});
it('fails on HTTP 200 database error envelopes', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ error: 'failed' }))
  );
  await expect(refreshBrilStash(['--publish'])).rejects.toThrow();
});

it('rejects unsafe dry runs without writing', async () => {
  outcome = 'unsafe';
  await expect(refreshBrilStash(['--check'])).rejects.toThrow(
    'Unsafe transition'
  );
  expect(calls).toHaveLength(4);
});

it('refuses a changed source snapshot at publication', async () => {
  outcome = 'drift';
  await expect(refreshBrilStash(['--publish'])).rejects.toThrow();
  expect(calls.at(-1)).toContain('delete from private.brilstash_uploads');
});

it('rejects a stale workflow after uploading and before publication', async () => {
  vi.stubEnv('GITHUB_ACTIONS', 'true');
  vi.stubEnv('GITHUB_SHA', 'fixture');
  vi.stubEnv('GH_TOKEN', 'fixture');
  await expect(refreshBrilStash(['--publish'])).rejects.toThrow(
    'Superseded workflow'
  );
  expect(calls.join('')).not.toContain('rotate_brilstash');
  expect(calls.at(-1)).toContain('delete from private.brilstash_uploads');
});
it('rejects stale candidate inventory during check', async () => {
  outcome = 'bad-inventory';
  await expect(refreshBrilStash(['--check'])).rejects.toThrow(
    'Invalid candidate inventory'
  );
});
