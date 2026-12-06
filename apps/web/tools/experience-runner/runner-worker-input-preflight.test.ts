// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  claimWorkerInputPreflight,
  formatWorkerInputPreflightHeader,
  matchesClaimedWorkerInput,
  readBoundedRunnerText,
} from './runner-worker-input-preflight';

describe('runner-worker-input-preflight', () => {
  it('verifies HMAC preflight headers, rejects replays/tampering/concurrency overflow, and bounds stream reads', async () => {
    const key = new Uint8Array(32).fill(9);
    const nonce = 'b'.repeat(64);
    const toolchain = 'c'.repeat(64);
    const now = 1_700_000_000_000;
    const expiresAt = now + 30_000;
    const consumed = new Map<string, { expiry: number; lane: string }>();
    const laneCounts = new Map<string, number>();

    const header = formatWorkerInputPreflightHeader(
      key,
      nonce,
      expiresAt,
      toolchain
    );
    expect(
      claimWorkerInputPreflight({
        rawHeader: `${header.slice(0, -1)}0`,
        key,
        toolchainDigest: toolchain,
        time: now,
        largeReaders: 0,
        consumed,
        laneCounts,
      })
    ).toMatchObject({ ok: false, status: 401 });

    const claimed = claimWorkerInputPreflight({
      rawHeader: header,
      key,
      toolchainDigest: toolchain,
      time: now,
      largeReaders: 0,
      consumed,
      laneCounts,
    });
    expect(claimed).toEqual({
      ok: true,
      preflight: { nonce, expiresAt },
    });

    // Replay of same nonce fails with 409
    expect(
      claimWorkerInputPreflight({
        rawHeader: header,
        key,
        toolchainDigest: toolchain,
        time: now,
        largeReaders: 0,
        consumed,
        laneCounts,
      })
    ).toEqual({ ok: false, status: 409 });

    // >= 2 concurrent largeReaders fails with 429
    const nonce2 = 'd'.repeat(64);
    const header2 = formatWorkerInputPreflightHeader(
      key,
      nonce2,
      expiresAt,
      toolchain
    );
    expect(
      claimWorkerInputPreflight({
        rawHeader: header2,
        key,
        toolchainDigest: toolchain,
        time: now,
        largeReaders: 2,
        consumed,
        laneCounts,
      })
    ).toEqual({ ok: false, status: 429 });

    if (claimed.ok) {
      expect(
        matchesClaimedWorkerInput(
          claimed.preflight,
          {
            kind: 'storefront-worker-build',
            lane: 'owner',
            nonce,
            expiresAt,
            toolchainDigest: toolchain,
          },
          toolchain
        )
      ).toBe(true);
      expect(
        matchesClaimedWorkerInput(
          claimed.preflight,
          {
            kind: 'prerender',
            lane: 'owner',
            nonce,
            expiresAt,
            toolchainDigest: toolchain,
          },
          toolchain
        )
      ).toBe(false);
    }

    const okBody = new Response('hello-runner').body;
    expect(await readBoundedRunnerText(okBody, 64)).toBe('hello-runner');

    const overBody = new Response('exceeds-ten-bytes').body;
    await expect(readBoundedRunnerText(overBody, 10)).rejects.toThrow(
      'RUNNER_MESSAGE_BUDGET'
    );
  });
});
