/**
 * Window over which phones spread their first status check once the
 * countdown reaches zero. Each player's quiz clock starts when their own
 * attempt starts, so a later check costs a short wait, never quiz time.
 */
export const WAITING_ROOM_KICKOFF_SPREAD_MS = 3_000;

/**
 * Smaller jitter window for clients that enter the waiting room after the
 * universal start time: avoids a synchronized burst without making late
 * joiners wait through the full kickoff spread.
 */
export const WAITING_ROOM_LATE_JOIN_SPREAD_MS = 500;
