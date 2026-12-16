import { expect, it, vi } from 'vitest';
import {
  canonicalManifest,
  digestBytes,
} from '@/lib/experience/manifest-digest';
import { confirmMobileSave } from './confirm-mobile-save';

vi.mock('@/lib/experience/authorization', () => ({
  ownerRpcArgs: () => ({ p_merchant: 'qa' }),
}));
const manifest = { files: [] };
const head = {
  version: 9,
  artifactId: 'next',
  baseDigest: digestBytes(canonicalManifest(manifest)),
};
const saved = { version: 9, artifactId: 'next', conflict: false };
it.each([
  { data: null },
  { data: [] },
  { data: saved, error: Error('denied') },
  { data: { ...saved, version: 10 } },
  { data: { ...saved, artifactId: 'other' } },
  { data: { ...saved, conflict: true } },
  {},
])('returns false on invalid confirmations %#', async (response) => {
  const rpc = vi.fn().mockResolvedValue(response);
  expect(
    await confirmMobileSave(
      { supabase: { rpc } } as never,
      head,
      manifest as never,
      'base',
      'key'
    )
  ).toBe(false);
});
it('accepts only a matching replay', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: saved });
  expect(
    await confirmMobileSave(
      { supabase: { rpc } } as never,
      head,
      manifest as never,
      'base',
      'key'
    )
  ).toBe(true);
});
