import { describe, expect, it } from 'vitest';
import { isValidTenantUuid, readBoundedResponseJson } from './supabase-rpc';

describe('supabase-rpc helpers', () => {
  it('validates tenant UUIDs and aborts oversized streams above 256 KiB', async () => {
    expect(isValidTenantUuid('11111111-1111-4111-8111-111111111111')).toBe(
      true
    );
    expect(isValidTenantUuid('not-a-uuid')).toBe(false);

    const ok = await readBoundedResponseJson(new Response('{"ok":true}'));
    expect(ok).toEqual({ ok: true });

    await expect(
      readBoundedResponseJson(new Response('x'.repeat(300_000)))
    ).rejects.toThrow('OUTBOUND_RESPONSE_OVERSIZE');
  });
});
