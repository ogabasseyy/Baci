import { describe, expect, it } from 'vitest';
import { createStorefrontPreflightCircuitBreaker } from './storefront-preflight-circuit-breaker';

const THRESHOLD = 3;
const COOLDOWN_MS = 1_000;

function createBreaker() {
  return createStorefrontPreflightCircuitBreaker({
    threshold: THRESHOLD,
    cooldownMs: COOLDOWN_MS,
  });
}

describe('createStorefrontPreflightCircuitBreaker', () => {
  it('is closed by default', () => {
    const breaker = createBreaker();

    expect(breaker.isOpen(0)).toBe(false);
  });

  it('stays closed while failures remain below the threshold', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);

    expect(breaker.isOpen(0)).toBe(false);
  });

  it('opens after threshold consecutive failures', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordFailure(0);

    expect(breaker.isOpen(0)).toBe(true);
  });

  it('stays open for the entire cooldown window', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordFailure(0);

    expect(breaker.isOpen(COOLDOWN_MS - 1)).toBe(true);
  });

  it('becomes half-open (isOpen returns false) once the cooldown elapses', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordFailure(0);

    expect(breaker.isOpen(COOLDOWN_MS)).toBe(false);
  });

  it('re-opens immediately when the half-open probe fails', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordFailure(0);
    expect(breaker.isOpen(COOLDOWN_MS)).toBe(false); // half-open transition
    breaker.recordFailure(COOLDOWN_MS);

    expect(breaker.isOpen(COOLDOWN_MS)).toBe(true);
  });

  it('fully closes when the half-open probe succeeds', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordFailure(0);
    expect(breaker.isOpen(COOLDOWN_MS)).toBe(false); // half-open transition
    breaker.recordSuccess();
    // A single failure right after a success must not reopen the breaker —
    // recordSuccess is expected to have reset the consecutive-failure streak.
    breaker.recordFailure(COOLDOWN_MS);

    expect(breaker.isOpen(COOLDOWN_MS)).toBe(false);
  });

  it('resets the consecutive-failure streak on recordSuccess', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordSuccess();
    breaker.recordFailure(0);
    breaker.recordFailure(0);

    // Only 2 consecutive failures since the reset — still below THRESHOLD.
    expect(breaker.isOpen(0)).toBe(false);
  });

  it('returns true exactly once for a single open transition', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordFailure(0);

    expect(breaker.consumeOpenTransition()).toBe(true);
    expect(breaker.consumeOpenTransition()).toBe(false);
  });

  it('fires consumeOpenTransition again for a later, separate open transition', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordFailure(0);
    expect(breaker.consumeOpenTransition()).toBe(true);

    expect(breaker.isOpen(COOLDOWN_MS)).toBe(false); // half-open probe window
    breaker.recordFailure(COOLDOWN_MS); // probe fails -> re-opens

    expect(breaker.consumeOpenTransition()).toBe(true);
  });

  it('clears the failure streak, open state, and pending transition on reset', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordFailure(0);
    expect(breaker.isOpen(0)).toBe(true);

    breaker.reset();

    expect(breaker.isOpen(0)).toBe(false);
    expect(breaker.consumeOpenTransition()).toBe(false);
    breaker.recordFailure(0);
    breaker.recordFailure(0);
    // Still below THRESHOLD -- the pre-reset streak was cleared, not retained.
    expect(breaker.isOpen(0)).toBe(false);
  });

  it('uses a default threshold of 5 and a default cooldown when no options are given', () => {
    const breaker = createStorefrontPreflightCircuitBreaker();

    for (let i = 0; i < 4; i += 1) {
      breaker.recordFailure(0);
    }
    expect(breaker.isOpen(0)).toBe(false);

    breaker.recordFailure(0);

    expect(breaker.isOpen(0)).toBe(true);
  });

  it('admits only ONE half-open probe per cooldown window and fast-fails concurrent callers', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordFailure(0);

    // First caller after cooldown claims the single half-open probe.
    expect(breaker.isOpen(COOLDOWN_MS)).toBe(false);
    // Concurrent callers arriving before the probe settles fast-fail as open.
    expect(breaker.isOpen(COOLDOWN_MS)).toBe(true);
    expect(breaker.isOpen(COOLDOWN_MS + 500)).toBe(true);

    // Once the probe succeeds, normal traffic resumes.
    breaker.recordSuccess();
    expect(breaker.isOpen(COOLDOWN_MS + 500)).toBe(false);
  });

  it('provides non-mutating peekOpen and atomic tryAcquire/release probe ownership', () => {
    const breaker = createBreaker();

    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordFailure(0);

    // peekOpen inspects eligibility without claiming the half-open probe.
    expect(breaker.peekOpen(COOLDOWN_MS - 1)).toBe(true);
    expect(breaker.peekOpen(COOLDOWN_MS)).toBe(false);

    const probe = breaker.tryAcquire(COOLDOWN_MS);
    expect(probe).not.toBeNull();
    expect(breaker.peekOpen(COOLDOWN_MS)).toBe(true);
    expect(breaker.tryAcquire(COOLDOWN_MS)).toBeNull();

    // If the probe exits without settling, release() unlocks the half-open slot.
    probe?.release();
    const retryProbe = breaker.tryAcquire(COOLDOWN_MS + 10);
    expect(retryProbe).not.toBeNull();
    expect(breaker.tryAcquire(COOLDOWN_MS + 10)).toBeNull();

    // Failure re-opens immediately for another cooldown window.
    retryProbe?.recordFailure(COOLDOWN_MS + 10);
    expect(breaker.isOpen(COOLDOWN_MS + 10)).toBe(true);
    expect(breaker.consumeOpenTransition()).toBe(true);
    expect(breaker.isOpen(COOLDOWN_MS * 2 + 9)).toBe(true);
    expect(breaker.isOpen(COOLDOWN_MS * 2 + 10)).toBe(false);
  });

  it('prevents a stale pre-open attempt from hijacking an active half-open probe', () => {
    const breaker = createBreaker();

    const staleAttempt = breaker.tryAcquire(0);
    expect(staleAttempt).not.toBeNull();

    // Threshold consecutive failures open the breaker.
    breaker.recordFailure(0);
    breaker.recordFailure(0);
    breaker.recordFailure(0);
    expect(breaker.consumeOpenTransition()).toBe(true);

    // Cooldown expires and a fresh half-open probe is claimed.
    const halfOpenProbe = breaker.tryAcquire(COOLDOWN_MS);
    expect(halfOpenProbe).not.toBeNull();

    // Stale pre-open request finishing late must neither close nor release the probe.
    staleAttempt?.recordSuccess();
    expect(breaker.peekOpen(COOLDOWN_MS)).toBe(true);
    expect(breaker.tryAcquire(COOLDOWN_MS)).toBeNull();

    // Active probe settling closes cleanly.
    halfOpenProbe?.recordSuccess();
    expect(breaker.isOpen(COOLDOWN_MS)).toBe(false);
  });
});
