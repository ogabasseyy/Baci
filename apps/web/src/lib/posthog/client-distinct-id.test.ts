// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getPostHogClientDistinctId,
  registerPostHogClientDistinctIdReader,
} from './client-distinct-id';

describe('getPostHogClientDistinctId', () => {
  beforeEach(() => {
    registerPostHogClientDistinctIdReader(null);
    localStorage.clear();
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN', 'phc_client_test');
  });

  afterEach(() => {
    registerPostHogClientDistinctIdReader(null);
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('prefers the registered live SDK reader over persisted localStorage', () => {
    localStorage.setItem(
      'ph_phc_client_test_posthog',
      JSON.stringify({ distinct_id: 'persisted-id-1' })
    );
    registerPostHogClientDistinctIdReader(() => 'live-sdk-id-2');

    expect(getPostHogClientDistinctId()).toBe('live-sdk-id-2');
  });

  it('falls back to persisted identity when the SDK has not booted yet', () => {
    localStorage.setItem(
      'ph_phc_client_test_posthog',
      JSON.stringify({ distinct_id: 'persisted-id-1' })
    );

    expect(getPostHogClientDistinctId()).toBe('persisted-id-1');
  });

  it('returns undefined when opted out or when identity looks like PII', () => {
    registerPostHogClientDistinctIdReader(() => 'ada@example.com');
    expect(getPostHogClientDistinctId()).toBeUndefined();

    registerPostHogClientDistinctIdReader(() => 'valid-anon-id');
    localStorage.setItem('__ph_opt_in_out_phc_client_test', '0');
    expect(getPostHogClientDistinctId()).toBeUndefined();
  });
});
