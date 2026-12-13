interface RateLimitConfig {
  maxRequests: number;
  windowMs: number;
  /**
   * Abuse-sensitive buckets deny when the distributed backend is
   * unavailable instead of falling back to the per-instance memory
   * store (which cold starts and horizontal scaling would multiply).
   */
  failClosedWithoutRedis?: boolean;
}

interface RateLimitMatch {
  config: RateLimitConfig;
  pattern: string;
}

const CHECKOUT_LIMITS: Record<string, RateLimitConfig> = {
  // Concurrent checkout tabs send analytics and refresh availability while
  // loading delivery options. Keep each operation at the existing 50/min
  // network ceiling so background traffic cannot crowd out courier quotes.
  // Provider limits still apply independently of these middleware counters.
  '/api/events': { maxRequests: 50, windowMs: 60_000 },
  '/api/payments/oxygen/storefront-availability': {
    maxRequests: 50,
    windowMs: 60_000,
  },
  '/api/payments/redvault/availability': { maxRequests: 50, windowMs: 60_000 },
  '/api/shipping/locations': { maxRequests: 50, windowMs: 60_000 },
  '/api/shipping/quotes': { maxRequests: 50, windowMs: 60_000 },
  // Eligibility used to charge the 100/min storefront counter both in
  // middleware and in the handler. Enforce the same 50 calls once here.
  '/api/storefront/pay-on-delivery/eligibility': {
    maxRequests: 50,
    windowMs: 60_000,
  },
};

export function isCheckoutRateLimitPattern(pattern: string): boolean {
  return Object.hasOwn(CHECKOUT_LIMITS, pattern);
}

const RATE_LIMITS: Record<string, RateLimitConfig> = {
  ...CHECKOUT_LIMITS,
  '/api/storefront/experience': { maxRequests: 240, windowMs: 60_000 },
  // Submission writes have their own budget; typing and result reads do not consume it.
  '/api/search/submissions': { maxRequests: 20, windowMs: 60_000 },
  // Search assistance is an expensive public AI call — keep it at the same
  // per-IP budget as quiz generation instead of the generic 50/min default.
  '/api/search/assist': { maxRequests: 5, windowMs: 60_000 },
  // Anonymous device check (swap): each call is a multimodal AI request and
  // cookie-less callers (the mobile app) pass no CSRF gate, so this budget
  // is the abuse bound.
  // Fail closed without Redis: per-instance memory counters would not bound
  // paid AI calls.
  '/api/ai/grade-device': {
    maxRequests: 5,
    windowMs: 60_000,
    failClosedWithoutRedis: true,
  },
  // Migration preview validation polls the active job about once per second.
  // Keep this prefix above the default ceiling so the UI can stream progress
  // without tripping middleware rate limiting during normal use.
  '/api/import-jobs': { maxRequests: 240, windowMs: 60_000 },
  // Anonymous ad landings can arrive through carrier NAT bursts; the endpoint is
  // cheap and only returns validated Set-Cookie headers, so keep it above the
  // generic API ceiling to avoid losing paid-click attribution.
  '/api/attr': { maxRequests: 1000, windowMs: 60_000 },
  // First-time edge handoff and storefront shoppers behind carrier NAT arrive
  // without a CSRF cookie, so fetchWithCsrf calls GET /api/csrf before
  // destination bootstrap or redemption. The route only mints a random
  // double-submit cookie (zero DB/external I/O), so isolate it from the 50/min
  // default and pair it with per-credential CGNAT bucketing.
  '/api/csrf': { maxRequests: 120, windowMs: 60_000 },
  '/api/orders': { maxRequests: 10, windowMs: 60_000 },
  '/api/products': { maxRequests: 30, windowMs: 60_000 },
  // Merchant Agent Phase 1 pilot: IP ceiling sits above the per-user+merchant
  // 25/min sliding window so multi-staff stores behind NAT don't starve.
  '/api/merchant/agent': { maxRequests: 60, windowMs: 60_000 },
  // Keep autocomplete traffic from consuming the generic API budget before
  // the follow-up place-details request can complete.
  '/api/places': { maxRequests: 60, windowMs: 60_000 },
  // Keep a details lookup available even after a long autocomplete burst.
  '/api/places/details': { maxRequests: 60, windowMs: 60_000 },
  '/api/storefront': { maxRequests: 100, windowMs: 60_000 },
  // Public read-only Streamable HTTP MCP server for published storefronts.
  '/api/mcp': { maxRequests: 60, windowMs: 60_000 },
  // Anonymous cart bootstrap mints retry identity without a proof, so it
  // gets its own tight per-IP bucket below the storefront ceiling. Cart
  // reads/writes stay on the parent bucket plus tenant/principal quotas.
  '/api/storefront/cart/bootstrap': { maxRequests: 20, windowMs: 60_000 },
  // Handoff preview is unauthenticated and redemption carries a
  // single-use capability: bound below the storefront ceiling.
  '/api/storefront/cart/handoff': { maxRequests: 20, windowMs: 60_000 },
  // CORS preflights on edge cart endpoints create no cart or grant and are
  // cached per browser/URL via Access-Control-Max-Age, but 500+ first-time
  // shoppers behind one CGNAT IP each issue distinct preflights across
  // bootstrap, cart, commands, and handoff (2,000+ OPTIONS/min). Size this
  // shared bucket to cover the full multi-step CGNAT shopper flow.
  '/api/storefront/cart/preflight': { maxRequests: 3_000, windowMs: 60_000 },
  // Each delivery estimate verifies the shared cart and reads merchant rates;
  // this optional shopper action gets a tighter public IP budget while
  // retaining the standard bounded memory fallback during Redis outages.
  '/api/storefront/chatwoot/context/delivery-options': {
    maxRequests: 30,
    windowMs: 60_000,
  },
  // The MCP legacy bridge is a server-to-server capability behind one
  // egress identity. Middleware keys this bucket by a hash of the
  // well-formed legacy token (see checkRateLimit), never by the shared
  // broker IP, so tokens do not couple; 600/min per token is the
  // pre-authentication bound on merchant resolution, above the route's
  // per merchant + token quota (120/min) enforced after resolution.
  '/api/storefront/cart/legacy': { maxRequests: 600, windowMs: 60_000 },
  '/api/storefront/negotiation-evidence': {
    maxRequests: 10,
    windowMs: 60_000,
  },
  '/api/storefront/imei-check': { maxRequests: 10, windowMs: 60_000 },
  // Sign-in codes are also limited per email address inside the route (4 a
  // minute, with a lockout after repeated wrong codes). The per-address
  // budget only bounds one address spraying many inboxes, and has to leave
  // room for shoppers who share a mobile carrier address.
  '/api/storefront/auth/send-code': { maxRequests: 20, windowMs: 60_000 },
  '/api/storefront/auth/verify-code': { maxRequests: 30, windowMs: 60_000 },
  // Product-request intake writes to the merchant inbox. The DB also caps
  // each merchant at 50/hour, so bound one IP to 10/hour: a single caller
  // can no longer exhaust the merchant-wide budget, while genuine
  // zero-result requests (rare, form-gated) stay well under the ceiling
  // even behind carrier NAT. Fail closed without Redis: the per-instance
  // memory fallback would let one caller burn the merchant-wide DB
  // budget during an outage, blocking genuine requests and spamming
  // the inbox — a 429 outage for a rare form beats inbox exhaustion.
  '/api/storefront/product-requests': {
    maxRequests: 10,
    windowMs: 3_600_000,
    failClosedWithoutRedis: true,
  },
  // Each wallet PIN set, change or reset runs a 32 MiB scrypt derivation, so
  // keep one IP address's budget small and never fall back to a per-instance
  // memory bucket that scaling would multiply. The database owns the wrong-PIN
  // lockout; this only bounds hashing cost.
  '/api/storefront/customer/wallet-pin': {
    maxRequests: 10,
    windowMs: 60_000,
    failClosedWithoutRedis: true,
  },
  // Status reads do no hashing; keep them out of the mutation budget above.
  '/api/storefront/customer/wallet-pin/status': {
    maxRequests: 60,
    windowMs: 60_000,
    failClosedWithoutRedis: true,
  },
  '/api/customers': { maxRequests: 20, windowMs: 60_000 },
  '/api/newsletter': { maxRequests: 5, windowMs: 900_000 },
  '/api/wallet': { maxRequests: 5, windowMs: 60_000 },
  '/api/payments/credit-direct/sign': { maxRequests: 5, windowMs: 60_000 },
  // GIG status webhooks are unauthenticated until decrypted, and each one
  // costs a PBKDF2 derivation (10k SHA-1 rounds). Give the carrier's egress
  // its own per-IP bucket so scan bursts never share the generic default.
  // Deliberately not failClosedWithoutRedis: one derivation is a few ms of
  // CPU, so the per-instance fallback's multiplied budget stays cheap, while
  // 429s during a Redis outage would turn away genuine GIG deliveries.
  '/api/webhooks/gigl': { maxRequests: 60, windowMs: 60_000 },
  // Quiz: the Gemma generation route is an expensive AI call, and the claim
  // routes mint real prizes/cash — keep both well below the per-IP default.
  '/api/merchant/quiz/generate': { maxRequests: 5, windowMs: 60_000 },
  // Activation is a cheap DB status flip on its own path so it never competes
  // with the generation bucket — an admin can generate several drafts, then
  // review and open one without being throttled by the AI-call limit.
  '/api/merchant/quiz/activate': { maxRequests: 20, windowMs: 60_000 },
  // App requests under /api/quiz are charged per signed-in player (see
  // quiz-player-rate-limit.ts); these budgets apply per address only to
  // browser sessions.
  '/api/quiz/attempts/start': { maxRequests: 20, windowMs: 60_000 },
  // Recovery, the event list and the attestation challenge each get their own
  // budget so they cannot use up the generic bucket (or each other's) in the
  // seconds around a quiz start.
  '/api/quiz/attempts/active': { maxRequests: 60, windowMs: 60_000 },
  '/api/quiz/events': { maxRequests: 60, windowMs: 60_000 },
  '/api/quiz/attestation': { maxRequests: 30, windowMs: 60_000 },
  // A player refreshes live standings on a bounded timer. Keep this bucket
  // separate from unrelated API traffic so players behind one carrier NAT do
  // not exhaust the generic per-IP budget.
  '/api/quiz/leaderboard': { maxRequests: 120, windowMs: 60_000 },
  '/api/quiz/awards/cash/claim': { maxRequests: 10, windowMs: 60_000 },
  '/api/quiz/prizes/grand/claim': { maxRequests: 10, windowMs: 60_000 },
  default: { maxRequests: 50, windowMs: 60_000 },
};

const DYNAMIC_RATE_LIMITS: ReadonlyArray<{
  config: RateLimitConfig;
  pattern: string;
  pathname: RegExp;
}> = [
  {
    // One answer per question, a few seconds apart, plus retries. Kept apart
    // from the generic bucket so other API traffic can never cost a player a
    // question.
    config: { maxRequests: 120, windowMs: 60_000 },
    pattern: '/api/quiz/attempts/:attemptId/answers',
    pathname: /^\/api\/quiz\/attempts\/[^/]+\/answers\/?$/,
  },
  {
    config: { maxRequests: 120, windowMs: 60_000 },
    pattern: '/api/quiz/attempts/:attemptId/result',
    pathname: /^\/api\/quiz\/attempts\/[^/]+\/result\/?$/,
  },
];

class TrieNode {
  children = new Map<string, TrieNode>();
  config: RateLimitConfig | null = null;
  pattern: string | null = null;
}

function buildTrie(patterns: Record<string, RateLimitConfig>): TrieNode {
  const root = new TrieNode();
  for (const [pattern, config] of Object.entries(patterns)) {
    if (pattern === 'default') continue;
    const segments = pattern.split('/').filter(Boolean);
    let node = root;
    for (const segment of segments) {
      let childNode = node.children.get(segment);
      if (!childNode) {
        childNode = new TrieNode();
        node.children.set(segment, childNode);
      }
      node = childNode;
    }
    node.config = config;
    node.pattern = pattern;
  }
  return root;
}

const rateLimitTrie = buildTrie(RATE_LIMITS);

export function getRateLimitConfig(pathname: string): RateLimitMatch {
  const dynamicMatch = DYNAMIC_RATE_LIMITS.find(({ pathname: matcher }) =>
    matcher.test(pathname)
  );
  if (dynamicMatch) {
    return { config: dynamicMatch.config, pattern: dynamicMatch.pattern };
  }

  const segments = pathname.split('/').filter(Boolean);
  let node = rateLimitTrie;
  let lastConfig: RateLimitConfig | null = null;
  let lastPattern: string | null = null;

  for (const segment of segments) {
    const childNode = node.children.get(segment);
    if (!childNode) break;
    node = childNode;
    if (node.config) {
      lastConfig = node.config;
      lastPattern = node.pattern;
    }
  }

  return {
    config: lastConfig ?? RATE_LIMITS.default,
    pattern: lastPattern ?? 'default',
  };
}
