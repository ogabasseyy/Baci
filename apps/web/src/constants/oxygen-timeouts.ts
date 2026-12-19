// Each read may need a new partner token. Allow both attempts plus time for
// request handling, database persistence and delivery under the 300s route cap.
const partnerLoginMs = 30_000;
const eligibilityReadMs = 40_000;
const persistenceAndDeliveryMs = 20_000;
export const oxygenEligibilityActionTimeoutMs =
  2 * (partnerLoginMs + eligibilityReadMs) + persistenceAndDeliveryMs;
