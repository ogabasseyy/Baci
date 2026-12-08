import { describe, expect, it, vi } from 'vitest';
import {
  callAnonSupabaseRpc,
  isValidTenantUuid,
  readBoundedResponseJson,
  resolveTrustedOutboundTenantBinding,
  validateSupabaseRpcOrigin,
} from './supabase-rpc';

describe('supabase-rpc helpers', () => {
  it('validates tenant UUIDs and aborts oversized streams above 256 KiB', async () => {
    expect(isValidTenantUuid('11111111-1111-4111-8111-111111111111')).toBe(
      true
    );
    expect(isValidTenantUuid('not-a-uuid')).toBe(false);

    // Production mode ignores caller-controlled ctxProps unless ALLOW_LOCAL_HARNESS_CTX_PROPS is explicitly set
    expect(
      resolveTrustedOutboundTenantBinding(
        {},
        {
          merchantId: '11111111-1111-4111-8111-111111111111',
          merchantSlug: 'orbit-gadgets',
        }
      )
    ).toBeNull();
    expect(
      resolveTrustedOutboundTenantBinding(
        { ALLOW_LOCAL_HARNESS_CTX_PROPS: 'true' },
        {
          merchantId: '11111111-1111-4111-8111-111111111111',
          merchantSlug: 'orbit-gadgets',
        }
      )
    ).toMatchObject({
      trustedMerchantId: '11111111-1111-4111-8111-111111111111',
      trustedMerchantSlug: 'orbit-gadgets',
    });

    const ok = await readBoundedResponseJson(new Response('{"ok":true}'));
    expect(ok).toEqual({ ok: true });

    await expect(
      readBoundedResponseJson(new Response('x'.repeat(300_000)))
    ).rejects.toThrow('OUTBOUND_RESPONSE_OVERSIZE');
  });

  it('enforces https-only public hostnames and RPC identifier allowlisting before outbound fetch', async () => {
    expect(validateSupabaseRpcOrigin('https://orbit.supabase.co')).toBe(
      'https://orbit.supabase.co'
    );
    for (const unsafeUrl of [
      'http://orbit.supabase.co',
      'https://169.254.169.254',
      'https://127.0.0.1:54321',
      'https://[::1]',
      'https://localhost',
      'https://localhost.',
      'https://metadata.google.internal',
      'https://metadata.google.internal.',
      'https://rebind.attacker.example',
      'https://evil-supabase.co',
      'https://orbit.supabase.co:8443',
      'https://user:secret@orbit.supabase.co',
      'https://orbit.supabase.co/extra-path',
    ]) {
      expect(() => validateSupabaseRpcOrigin(unsafeUrl)).toThrow(
        'INVALID_SUPABASE_URL'
      );
    }

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(
      callAnonSupabaseRpc(
        'https://169.254.169.254',
        'anon-key',
        'search_edge_storefront_catalog',
        {},
        new AbortController().signal
      )
    ).rejects.toThrow('INVALID_SUPABASE_URL');
    await expect(
      callAnonSupabaseRpc(
        'https://orbit.supabase.co',
        'anon-key',
        '../../admin',
        {},
        new AbortController().signal
      )
    ).rejects.toThrow('INVALID_SUPABASE_RPC_NAME');
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(new Response('{"items":[]}'));
    await callAnonSupabaseRpc(
      'https://orbit.supabase.co',
      'anon-key',
      'search_edge_storefront_catalog',
      { p_merchant_id: '11111111-1111-4111-8111-111111111111' },
      new AbortController().signal
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://orbit.supabase.co/rest/v1/rpc/search_edge_storefront_catalog',
      expect.objectContaining({
        method: 'POST',
        redirect: 'manual',
      })
    );

    fetchSpy.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.example/leak' },
      })
    );
    await expect(
      callAnonSupabaseRpc(
        'https://orbit.supabase.co',
        'anon-key',
        'search_edge_storefront_catalog',
        { p_merchant_id: '11111111-1111-4111-8111-111111111111' },
        new AbortController().signal
      )
    ).rejects.toThrow('SUPABASE_RPC_REDIRECT_BLOCKED');
    fetchSpy.mockRestore();
  });
});
