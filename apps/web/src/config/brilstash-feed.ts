export const BRILSTASH_FEED_PATH = '/partners/yield/brilpay/products';

// Keep this in sync with the pilot-slot, generation payload and
// first-activation checks in the BrilStash migrations.
export const BRILSTASH_PILOT_LISTING_LIMIT = 7;

// Matches the opt-in on-demand policy in the BrilStash source reader.
export const BRILSTASH_ON_DEMAND_CAPACITY = 100;
// Match the reader and generation validator in the installation price-floor
// migration (20261201111135_enforce_brilstash_installation_price_floor.sql).
export const BRILSTASH_PARTNER_PRICE_FLOOR = 250_000;

// Match the database reader's live page rules and the handoff probe URL check.
export const BRILSTASH_FULL_FEED_QUERY = {
  page: 1,
  limit: 100,
  min_price: 0,
} as const;

export const BRILSTASH_JSON_MAX_BYTES = 256 * 1024;

// Leave the route time to return a controlled 503 within the probe budget.
export const BRILSTASH_DB_READ_TIMEOUT_MS = 8000;
export const BRILSTASH_FEED_PROBE_TIMEOUT_MS = 10000;
