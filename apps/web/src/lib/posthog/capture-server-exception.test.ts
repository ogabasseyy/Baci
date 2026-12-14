import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const postHogMocks = vi.hoisted(() => ({
  captureExceptionImmediate: vi.fn(),
  postHogConstructor: vi.fn(),
}));

vi.mock('posthog-node', () => ({
  PostHog: vi.fn().mockImplementation(function PostHogMock(
    token: string,
    options: unknown
  ) {
    postHogMocks.postHogConstructor(token, options);
    return {
      captureExceptionImmediate: postHogMocks.captureExceptionImmediate,
    };
  }),
}));

describe('PostHog captureServerException v6 payload', () => {
  beforeEach(() => {
    vi.resetModules();
    postHogMocks.captureExceptionImmediate.mockReset();
    postHogMocks.postHogConstructor.mockReset();
    vi.stubEnv('POSTHOG_PROJECT_TOKEN', '');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN', '');
    vi.stubEnv('POSTHOG_HOST', '');
    vi.stubEnv('POSTHOG_RELEASE_VERSION', '');
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '');
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', '');
    vi.stubEnv('VERCEL_ENV', '');
    vi.stubEnv('VERCEL_URL', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('captures server exceptions immediately with sanitized properties', async () => {
    vi.stubEnv('POSTHOG_PROJECT_TOKEN', 'ph_test');
    vi.stubEnv('POSTHOG_HOST', 'https://eu.i.posthog.com/');
    vi.stubEnv('POSTHOG_RELEASE_VERSION', 'release-1');
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'vercel-sha');
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'main');
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('VERCEL_URL', 'https://baci-git-main.vercel.app/');
    const { captureServerException } = await import('./server');
    const error = new Error('boom');

    await expect(
      captureServerException(error, {
        app_surface: 'mobile',
        runtime: 'browser',
        route_path: '/checkout',
        email: 'buyer@example.com',
      })
    ).resolves.toBe(true);

    expect(postHogMocks.postHogConstructor).toHaveBeenCalledWith('ph_test', {
      host: 'https://eu.i.posthog.com',
      flushAt: 1,
      flushInterval: 0,
    });
    expect(postHogMocks.captureExceptionImmediate).toHaveBeenCalledWith(
      expect.any(Error),
      {
        distinctId: 'baci-web-server',
        properties: expect.objectContaining({
          app_surface: 'web',
          runtime: 'nodejs',
          deployment_environment: 'production',
          release_version: 'release-1',
          git_commit_sha: 'vercel-sha',
          git_commit_ref: 'main',
          vercel_environment: 'production',
          vercel_url: 'baci-git-main.vercel.app',
          route_path: '/checkout',
          email: '[Filtered]',
        }),
      }
    );
    expect(postHogMocks.captureExceptionImmediate.mock.calls[0]?.[0]).not.toBe(
      error
    );
  });

  it('normalizes blank Next.js request errors with digest and route context', async () => {
    vi.stubEnv('POSTHOG_PROJECT_TOKEN', 'ph_test');
    const { captureServerException } = await import('./server');
    const error = Object.assign(new Error(''), {
      digest: 'NEXT_DIGEST_123',
      stack: 'Error: at render',
    });
    error.name = 'NextRenderError';

    await expect(
      captureServerException(error, {
        next_error_digest: 'NEXT_DIGEST_123',
        request_path: '/blog',
        route_path: '/(storefront)/[slug]/(blog)/blog/page',
      })
    ).resolves.toBe(true);

    const capturedError = postHogMocks.captureExceptionImmediate.mock
      .calls[0]?.[0] as (Error & { cause?: Error }) | undefined;
    expect(capturedError).toBeInstanceOf(Error);
    expect(capturedError).not.toBe(error);
    expect(capturedError?.name).toBe('NextRenderError');
    expect(capturedError?.stack).toBe('Error: at render');
    expect(capturedError?.cause).toBeInstanceOf(Error);
    expect(capturedError?.cause?.name).toBe('NextRenderError');
    expect(capturedError?.cause?.stack).toBe('Error: at render');
    expect(capturedError?.message).toContain('NEXT_DIGEST_123');
    expect(capturedError?.message).toContain('/blog');
    expect(postHogMocks.captureExceptionImmediate).toHaveBeenCalledWith(
      capturedError,
      {
        distinctId: 'baci-web-server',
        properties: expect.objectContaining({
          next_error_digest: 'NEXT_DIGEST_123',
          request_path: '/blog',
        }),
      }
    );
    expect(postHogMocks.captureExceptionImmediate).toHaveBeenCalledTimes(1);
  });
});
