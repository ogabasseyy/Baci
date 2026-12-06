// Liveness can flip the instant a merchant renames BACK to a retired slug. This
// is BOTH the redirect-loop residual bound (a rename-back can be served stale
// for at most this long) AND the liveness DB-read-rate knob under bot floods.
// Keep it small; raising it toward POSITIVE_TTL re-grows the loop window.
export const LIVENESS_TTL = 10_000; // 10 seconds
