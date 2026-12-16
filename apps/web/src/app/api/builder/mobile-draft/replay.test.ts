import './route.test-support';
import { expect, it, vi } from 'vitest';
import {
  canonicalManifest,
  digestBytes,
} from '@/lib/experience/manifest-digest';
import { POST } from './route';
import { f, merchantId, save } from './route.test-support';

it('recovers a lost save response only for the exact committed revision and retry key', async () => {
  const baseDigest = 'b'.repeat(64);
  const manifest = {
    entry: 'home.tsx',
    files: [{ path: 'home.tsx', content: 'export default ()=><h1>Old</h1>' }],
  };
  const digest = digestBytes(
    canonicalManifest({
      ...manifest,
      files: [{ path: 'home.tsx', content: 'export default ()=><h1>New</h1>' }],
    })
  );
  const rpc = vi.fn().mockResolvedValue({
    data: { version: 9, artifactId: 'next', conflict: false },
  });
  const query = {
    select: () => query,
    eq: () => query,
    single: () => ({ data: { manifest: structuredClone(manifest) } }),
  };
  f.owner.mockResolvedValue({
    merchantId,
    supabase: { from: () => query, rpc },
  });
  f.current.mockResolvedValue({
    version: 9,
    baseDigest: digest,
    artifactId: 'next',
  });
  f.runtime.mockReturnValue({ captureMobileDraft: f.capture });
  const call = (title: string) =>
    POST(
      new Request('https://example.org', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...save, title, merchantId, baseDigest }),
      })
    );
  expect((await call('New')).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith(
    'experience_apply_source',
    expect.objectContaining({
      p_expected: 8,
      p_base: baseDigest,
      p_payload: digest,
      p_retry: save.requestId,
      p_artifact: 'next',
    })
  );
  expect((await call('Other')).status).toBe(409);
  expect(rpc).toHaveBeenCalledTimes(1);
  rpc.mockResolvedValue({ data: { conflict: true } });
  expect((await call('New')).status).toBe(409);
  expect(f.save).not.toHaveBeenCalled();
});
