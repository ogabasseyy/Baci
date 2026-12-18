import { config as configureZod } from 'zod/v4/core';

// Disable Zod v4's JIT fastpass before any client schema is constructed so
// `allowsEval` never probes `new Function("")` under our strict CSP
// (`script-src` without `unsafe-eval`), which Chrome otherwise reports as a
// `kEvalViolation` inspector issue.
//
// Imported as the first side-effect module in `instrumentation-client.ts` so
// ES module evaluation order guarantees `jitless: true` is set before any
// sibling or transitive static import can construct a Zod object schema.
configureZod({ jitless: true });
