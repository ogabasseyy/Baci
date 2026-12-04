// Both build phases may execute 17 serial runner requests, each capped at 75s.
// The caller must leave room for the verifier's server-side deadline to settle.
export const pilotVerifierDeadlines = {
  build: { server: 1_320_000, client: 1_330_000 },
  capture: { server: 290_000, client: 300_000 },
} as const;
