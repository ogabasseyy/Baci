import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyTurnstileToken } from './turnstile';

describe('verifyTurnstileToken', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('skips verification when secretKey and siteKey are unset', async () => {
    const result = await verifyTurnstileToken({
      expectedAction: 'newsletter_subscribe',
      config: {
        allowedHostnames: [],
        configured: false,
      },
    });

    expect(result).toEqual({ ok: true, skipped: true });
  });

  it('fails closed in production when siteKey is set without secretKey', async () => {
    vi.stubEnv('NODE_ENV', 'production');

    const result = await verifyTurnstileToken({
      token: 'tok_123',
      expectedAction: 'newsletter_subscribe',
      config: {
        siteKey: '0x4AAAAAAGmKESoYyvymsdNZ',
        allowedHostnames: ['ogabassey.com'],
        configured: false,
      },
    });

    expect(result).toEqual({ ok: false, reason: 'misconfigured' });
  });

  it('rejects missing token when secretKey is configured', async () => {
    const result = await verifyTurnstileToken({
      token: '   ',
      expectedAction: 'newsletter_subscribe',
      config: {
        secretKey: 'test-secret',
        allowedHostnames: ['ogabassey.com'],
        configured: true,
      },
    });

    expect(result).toEqual({ ok: false, reason: 'missing_token' });
  });

  it('rejects empty allowedHostnames or localhost in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');

    const emptyHosts = await verifyTurnstileToken({
      token: 'tok_123',
      expectedAction: 'newsletter_subscribe',
      config: {
        secretKey: 'test-secret',
        allowedHostnames: [],
        configured: true,
      },
    });
    expect(emptyHosts).toEqual({ ok: false, reason: 'invalid_hostnames' });

    const localHosts = await verifyTurnstileToken({
      token: 'tok_123',
      expectedAction: 'newsletter_subscribe',
      config: {
        secretKey: 'test-secret',
        allowedHostnames: ['localhost'],
        configured: true,
      },
    });
    expect(localHosts).toEqual({ ok: false, reason: 'invalid_hostnames' });
  });

  it('verifies token against Cloudflare siteverify and checks action and hostname', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            success: true,
            action: 'newsletter_subscribe',
            hostname: 'ogabassey.com',
          }),
          { status: 200 }
        )
    );

    const result = await verifyTurnstileToken({
      token: 'valid-token',
      expectedAction: 'newsletter_subscribe',
      remoteIp: '198.51.100.10',
      config: {
        secretKey: 'test-secret',
        allowedHostnames: ['ogabassey.com', 'usebaci.com'],
        configured: true,
      },
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      ok: true,
      skipped: false,
      hostname: 'ogabassey.com',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify'
    );
    expect((init.body as URLSearchParams).toString()).toContain(
      'remoteip=198.51.100.10'
    );
  });

  it('fails closed on mismatched action, mismatched hostname, HTTP error, or network error', async () => {
    const baseConfig = {
      secretKey: 'test-secret',
      allowedHostnames: ['ogabassey.com'],
      configured: true,
    };

    const wrongAction = await verifyTurnstileToken({
      token: 'tok',
      expectedAction: 'newsletter_subscribe',
      config: baseConfig,
      fetchImpl: vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              success: true,
              action: 'other_action',
              hostname: 'ogabassey.com',
            }),
            { status: 200 }
          )
      ),
    });
    expect(wrongAction).toEqual({ ok: false, reason: 'verification_failed' });

    const wrongHost = await verifyTurnstileToken({
      token: 'tok',
      expectedAction: 'newsletter_subscribe',
      config: baseConfig,
      fetchImpl: vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              success: true,
              action: 'newsletter_subscribe',
              hostname: 'evil.example',
            }),
            { status: 200 }
          )
      ),
    });
    expect(wrongHost).toEqual({ ok: false, reason: 'verification_failed' });

    const httpFailure = await verifyTurnstileToken({
      token: 'tok',
      expectedAction: 'newsletter_subscribe',
      config: baseConfig,
      fetchImpl: vi.fn(async () => new Response('error', { status: 500 })),
    });
    expect(httpFailure).toEqual({ ok: false, reason: 'verification_failed' });

    const networkFailure = await verifyTurnstileToken({
      token: 'tok',
      expectedAction: 'newsletter_subscribe',
      config: baseConfig,
      fetchImpl: vi.fn(async () => {
        throw new Error('timeout');
      }),
    });
    expect(networkFailure).toEqual({
      ok: false,
      reason: 'verification_failed',
    });
  });
});
