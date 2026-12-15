

<!-- Source: .ruler/AGENTS.md -->

# Baci — AI-Native E-commerce Builder

**Baci** enables merchants to create complete e-commerce stores in minutes using Google Gemini for logo analysis, product descriptions, and store auto-configuration.

## Authorized use of repository material

Baci repository material is for work authorized by Baci's owner or maintainers. Agents may inspect, modify, test, and reference it to perform those tasks, including explicitly authorized or configured code review. Do not reuse, repurpose, publish, or distribute repository material for another project or outside an authorized task. Do not disclose secrets or private data. Third-party components remain subject to their own licenses, and applicable platform terms and legal rights continue to apply.

## Tech Stack

| Category | Technology |
|----------|------------|
| Framework | Next.js 16.2.9 (App Router) |
| Language | TypeScript 6.0.3 (strict mode) |
| UI | React 19 + shadcn/ui + Radix UI |
| Styling | Tailwind CSS 4.x (v4.3.0) |
| Database | Supabase (PostgreSQL with RLS) |
| Auth | Supabase Auth |
| State | React Context + Zustand |
| Forms | React Hook Form + Zod |
| AI | Google Gemini (2.0 Flash, 2.5 Flash Image, Imagen 3) |
| Payments | Korapay, Paystack, Kuda, Credit Direct |
| Email | ZeptoMail + React Email |
| Shipping | GIGL, Topship, Shiip |
| Linting | Biome (NOT ESLint) |
| Monorepo | pnpm + Turborepo |

## Monorepo Structure

```
Baci-app/
├── apps/
│   ├── web/                    # Next.js 16 (builder + storefronts)
│   │   └── src/
│   │       ├── app/            # App Router (pages + API routes, 40+ endpoints)
│   │       ├── ai/             # Google Gemini AI flows
│   │       ├── components/     # React components (ui/, themed/, storefront/, builder/, dashboard/)
│   │       ├── contexts/       # React Context providers
│   │       ├── hooks/          # Custom hooks
│   │       ├── lib/            # Utilities (supabase/, shipping/, sanitize*)
│   │       ├── store/          # Zustand stores
│   │       ├── types/          # TypeScript types
│   │       ├── schemas/        # Zod validation schemas
│   │       └── config/         # App configuration
│   ├── mobile-admin/           # Expo admin app
│   └── mobile-storefront/      # Expo customer storefront app
├── packages/
│   └── shared/                 # Shared schemas, types, utilities
└── supabase/
    └── migrations/             # Database migrations (90+ files, append-only)
```

## Commands

```bash
pnpm turbo dev        # Start dev server
pnpm turbo build      # Production build
pnpm turbo lint       # Biome linting
pnpm format           # Code formatting
pnpm turbo run typecheck:local --filter=@baci/web --concurrency=2  # Example for web
pnpm turbo test       # Run tests (Vitest for web/mobile-admin, Jest for mobile-storefront)
```

## Android Emulator QA

For `apps/mobile-admin`, Android emulator QA must start from:

```bash
pnpm --filter baci-mobile-admin android:emulator
```

This is the only supported emulator launch path for agents and automation. Do not launch the emulator directly or with `-gpu swiftshader_indirect`; the repo launcher owns GPU mode, Quick Boot, ADB reset, boot waiting, Android settle checks, the Metro ADB reverse, and ADB shell stability checks.
The default launcher AVD is `Baci_Pixel_9_Pro_XL_API_36_Google`, an Android 16 API 36 Google APIs Pixel 9 Pro XL profile with `auto` GPU, 2 CPU cores, and 4096 MB RAM. Use `BACI_ANDROID_AVD_NAME` only for explicit emulator-infrastructure fallback triage.
Build with `cd apps/mobile-admin/android && ./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a --console=plain`, then install with `pnpm --filter baci-mobile-admin android:install`; do not use Gradle `installDebug` for emulator QA on this host.
Run Metro for Android with `pnpm --filter baci-mobile-admin android:metro`; do not use a localhost-only Metro host for emulator QA because the dev client connects through `10.0.2.2`.
Launch the Android dev client with `pnpm --filter baci-mobile-admin android:launch`; do not use raw `adb shell am start` commands because the repo launcher owns the Metro reverse, settled-load check, package force-stop, and Expo dev-client URL.

## Deployment

- Hosted on **Vercel**; production deploys use a local/prebuilt CI build and must finish with `vercel deploy --prebuilt --prod`. The default runner is the VPS prebuilt flow on `bassey@82.29.190.219`; owner-approved emergency fallback may use a GitHub-hosted runner for the same prebuilt flow.
- Cron jobs in `vercel.json`
- Database on Supabase (always-on PostgreSQL)

## Draft-first pull requests

<!-- draft-first-policy:start -->

Authoritative source: `.ruler/AGENTS.md`. Keep this marked policy block identical in all agent instructions and the runbook; `.github/scripts/review-first-ci/agent-policy.test.mjs` checks the copies in CI.

Owner decision, 2026-11-12: agents must create pull requests as drafts (`gh pr create --draft`). Keep fixes and review rounds in draft. For same-repository drafts, Codex and Muse automatically review new pushes; reuse current-head reviews or in-flight requests rather than posting duplicate requests.

Before running `gh pr ready <pr>`, verify that **both Codex and Muse** have completed a clean general code review for the exact current `headRefOid`, with no unresolved actionable findings or later contradictory review metadata. Verify reviewer identity and reviewed SHA; a green workflow alone, skipped/failed review, quota message, resolved old thread, or older-head verdict is not a clean review. Fix findings and push while still in draft, then wait for both reviewers again. If either reviewer is unavailable, keep the PR draft and report the blocker; only an explicit owner exception may waive this readiness rule.

Record the reviewed base branch and base commit as well as the head. A base retarget can change the diff without changing `headRefOid`: return to draft and explicitly request a fresh `@codex review` after retargeting (the draft Codex workflow does not automatically handle base edits). Wait for a new Codex receipt after that request and a fresh Muse review for the new base; do not reuse a same-head receipt from the old base. Any base identity change invalidates readiness evidence. Pin Muse provenance, head/base identity and clean wording using the “What counts as Muse is clean” checklist in `docs/runbooks/review-first-ci.md`.

Fork PRs follow the same review requirements, but these secret-bearing automatic reviewers do not run on forks. Report that limitation promptly and keep the PR draft while the owner arranges a trusted same-repository review branch or records a specific reviewer exception. If draft conversion is unavailable, report it promptly, keep auto-merge disabled and do not merge or claim review readiness; request an owner-approved review path. Reviewer outages follow the same escalation path. Never silently waive a reviewer, wait indefinitely without reporting the blocker, or expose secrets to fork code.

If another code change or base sync is needed after marking ready, convert back to draft (`gh pr ready <pr> --undo`) **before pushing**, so both draft reviewers run again. Recheck both reviewers on the new head. Keep explicitly paused or deprioritized PRs draft until the owner resumes them, even when reviews are clean.

“Ready” means ready for review and required CI, not permission to merge. Merge only when authorized by the user, both reviewers are clean on the final head, all required checks pass, and actionable conversations are resolved. Until a required GitHub check enforces both reviews on the exact head, do not arm auto-merge; disable any existing auto-merge (`gh pr merge <pr> --disable-auto`) before changing the PR, and use `gh pr merge <pr> --squash --match-head-commit <reviewed-sha>` for an authorized merge to reject a changed head. This is an agent policy: Muse is not currently a required GitHub status check. For same-repository PRs selected by review-first CI (`on`, or `pilot` with the `review-first-ci` label), drafts run quick checks only, even when Codex is clean or `ci-now` is present. Fork PRs and PRs outside that selection retain their existing full-CI behavior, including while draft; the agent draft/readiness policy still applies to them. Marking ready releases heavy CI through the existing Codex gate; agents must verify both reviewers first. Muse remains an agent readiness requirement, not a machine-enforced verdict gate. On ready PRs, `ci-now` and timeout recovery do not waive either review before merging.

<!-- draft-first-policy:end -->

## Pull Request Workflow (review-first CI)

Owner decision 2026-11-11: the expensive CI no longer starts on every push. For a pull request from this repository, CI runs in two passes (details and switch: `docs/runbooks/review-first-ci.md`).

- **Push, then wait.** For selected same-repository PRs, the first pass runs only the quick checks (change detection, lint, typecheck, misc guards, mobile guardrails, silent-revert guard) and `Semgrep SAST`. `Build` and `Quality Gate` do not exist yet: the PR shows them as "Expected - waiting", and the jobs that would carry those names are skipped under the name "(deferred until Codex review)". Merge stays blocked. Selected drafts remain in this quick stage regardless of Codex status or `ci-now`; forks and unselected PRs retain full CI.
- **Codex starts the full CI.** Codex reviews each push. Once the PR is marked ready and Codex reports no major findings for the exact head commit, the `Review-first CI nudge` workflow re-runs the PR's CI run and the full suite (web test shards, mobile and shared tests, `Build`, DB replay, SQL suites, CWV contracts, checkout browser regression) starts by itself. Do not start CI by hand and do not re-run jobs to "get CI going".
- **Findings:** fix them and push; a new head commit needs a new Codex pass. Resolving a thread is not a clean verdict.
- **Break-glass, only when needed:** if Codex is down, rate limited or hung, or you have answered a finding with a recorded reason and no further pass will come, add the label `ci-now` (or comment `/ci-now`) and say why in the pull request. For selected ready PRs, the label stays until removed, so every later ready-PR push runs full CI at once: remove it when Codex is back. Selected drafts stay quick even with this label. With no Codex verdict at all for 30 minutes on a selected ready PR, full CI starts anyway, so nobody waits forever (a warning shows on the `changes` job; a draft's 30 minutes start when it is marked ready; the value is `DEFAULT_TIMEOUT_MINUTES` in `.github/scripts/review-first-ci/stage-decision.mjs`, overridable with the repository variable `BACI_CODEX_WAIT_TIMEOUT_MINUTES`).
- **Syncing with `main`** keeps Codex's verdict only when the PR's own diff is byte-identical; otherwise wait for a fresh Codex pass.
- **Never arm auto-merge (or merge) before Codex is clean on the final head.** The required checks only appear once the full CI starts, but a `ci-now` or timeout run can make them green without a Codex verdict.
- Switch: repository variable `BACI_REVIEW_FIRST_CI` (`on`; `pilot` = only PRs labelled `review-first-ci`; unset = the old behaviour, full CI on every push).



<!-- Source: .ruler/01-critical-rules.md -->

# Critical Rules (MUST READ FIRST)

## NEVER Do

- **NEVER** use the admin/service-role Supabase client for user-facing operations. Use `@/lib/supabase/server` for SSR and `@/lib/supabase/client` for browser.
- **TEMPORARY LOYALTY RESOLVER EXCEPTION (proposed 2026-10-19 in PR #3719; owner approval is recorded by merging that PR; expires when the loyalty resolver moves to a restricted worker role or on 2026-11-19, whichever comes first):** only these two server-side call graphs may construct the branded client through `apps/web/src/lib/loyalty/server-resolver-client.ts`: (1) `apps/web/src/app/api/storefront/discount/validate/route.ts` for the `get_loyalty_redemption_for_checkout` RPC only (merchant RPC and reads stay on the anon client); (2) `apps/web/src/lib/checkout/resolve-loyalty-checkout-code.ts` for the same RPC only (the merchant currency preview read stays on the anon client). The branded client must never be constructed for table queries, other RPCs, or any other importer; the helper and both call graphs are server-only and must never enter a client graph. No sibling route, generic service-role operation, or re-export inherits authorization. Resolver rows, codes, and service-role material must never enter logs beyond the existing error shape. The backend key inherently bypasses RLS; these controls constrain the approved call graphs, not that capability. Remove the exception when the restricted worker role is available, or obtain explicit reapproval by the fixed expiry.
- **TEMPORARY LEGACY ANALYTICS EXCEPTION (owner-approved 2026-07-18; expires when queue-only delivery activates or on 2026-09-16, whichever comes first):** only these exact server-side edges are authorized: (1) `apps/web/src/app/api/analytics/conversion/route.ts -> apps/web/src/lib/analytics/trusted-server-ad-platform-fanout.ts`, where the route may construct the branded `createServiceClient('event-pipeline')`; (2) `apps/web/src/app/api/events/route.ts -> apps/web/src/lib/analytics/trusted-server-ad-platform-fanout.ts`, under the same branded-client rule; and (3) the existing byte-frozen `apps/web/src/app/api/platform/events/route.ts -> apps/web/src/app/api/platform/events/platform-event-forwarding.ts -> apps/web/src/lib/supabase/admin.ts#createAdminClient()` edge. These edges are server-only by contract and must never be imported, re-exported, or bundled into a client graph. The two merchant edges may construct the privileged client only after tenant identity is independently resolved from trusted host/domain context and matches any request value. Their authority is limited to the exact merchant entitlement, merchant credential, and feature-setting projections needed for legacy analytics/conversion fanout; the platform edge retains only its exact platform-settings projection. Raw or body-selected tenant identity confers no authority; mismatch or unverified paths construct no privileged client. Credential values must never enter responses, logs, event payloads, or client bundles. No sibling module, fourth importer/edge, or generic service-role route use inherits authorization. The owner acknowledges that the backend key inherently bypasses RLS; these controls constrain approved use, not that capability. Remove or re-approve this exception at expiry; reapproval is required even if queue-only activation has not occurred.
- **TEMPORARY B0 CACHE-INVALIDATION EXCEPTION (owner-approved 2026-07-27; expires when B0 is retired in favor of queue-owned invalidation or on 2026-09-16, whichever comes first):** only `apps/web/src/app/api/cron/drain-cache-invalidations/route.ts` may construct the branded `createServiceClient('event-pipeline')`, and only after `CRON_SECRET` authentication succeeds. That route may pass validated claims to `apps/web/src/lib/drain-storefront-cache-invalidation.ts` and may use the branded client only for `claim_cache_invalidations`, `finish_cache_invalidation` (including failed or completed outcomes), and the aggregate-boolean-only `has_cache_invalidation_dead_letters` alert RPC. The route, drainer, and strict Cloudflare helper are server-only and must never be imported, re-exported, or bundled into a client graph. Service-role credentials, Cloudflare credentials, tenant secrets, and provider response bodies must never enter responses, logs, event payloads, or client bundles. No sibling route, helper, importer, re-export, generic service-role operation, table query, or additional RPC inherits authorization. The backend key inherently bypasses RLS; these controls constrain the approved edge, not that capability. Remove the exception with B0 retirement, or obtain explicit reapproval by the fixed expiry even if queue-owned invalidation is not yet active.
- **TEMPORARY WALLET FUNDING RECOVERY HMAC EXCEPTION (owner-approved 2026-09-06 in PR #3435; expires when HMAC provisioning moves to a restricted worker role or on 2026-09-16, whichever comes first):** only the CRON_SECRET-authenticated call graph rooted at `apps/web/src/app/api/cron/provision-wallet-funding-recovery-hmac/route.ts` may construct the branded client through `apps/web/src/lib/wallet/server-funding-recovery-hmac-client.ts`, and only after authentication succeeds. The privileged client is limited to the exact `set_merchant_wallet_funding_recovery_hmac_secret` RPC. The helper, route, and provisioner are server-only and must never enter a client graph. No sibling route, generic service-role operation, table query, additional RPC, importer, or re-export inherits authorization. The recovery HMAC secret, service-role material, and provider bodies must never enter responses, logs, event payloads, or client bundles. The backend key inherently bypasses RLS; these controls constrain the approved call graph, not that capability. Remove the exception when the restricted worker role is available, or obtain explicit reapproval by the fixed expiry.
- **TEMPORARY IMMEDIATE NOTIFICATION COMPLETION HMAC EXCEPTION (owner-approved 2026-09-25 in the PR 3468 follow-up; expires when HMAC provisioning moves to a restricted worker role or on 2026-10-09, whichever comes first):** only the CRON_SECRET-authenticated call graph rooted at `apps/web/src/app/api/cron/provision-immediate-notification-completion-hmac/route.ts` may construct the branded client through `apps/web/src/lib/immediate-order/server-completion-hmac-client.ts`, and only after authentication succeeds. The privileged client is limited to the exact `set_immediate_notification_completion_hmac_secret` RPC. The helper, route, and provisioner are server-only and must never enter a client graph. No sibling route, generic service-role operation, table query, additional RPC, importer, or re-export inherits authorization. The completion HMAC secret, service-role material, and provider bodies must never enter responses, logs, event payloads, or client bundles. The backend key inherently bypasses RLS; these controls constrain the approved call graph, not that capability. Remove the exception when the restricted worker role is available, or obtain explicit reapproval by the fixed expiry.
- **TEMPORARY SEARCH ANALYTICS INGESTION EXCEPTION (owner-approved 2026-10-09 in PR #3652; expires when search ingestion moves to a restricted worker role or on 2027-01-07, whichever comes first):** only the public call graph rooted at `apps/web/src/app/api/search/submissions/route.ts` may ingest through `apps/web/src/lib/search/server-analytics-client.ts#recordSearchSubmission`, and only after same-Origin validation and host-derived storefront resolution succeed. The wrapper is the sole importer of the branded `createServiceClient('search-analytics')` client and exposes only the single `search_analytics` insert with bounded values (merchant from the snapshot lookup, count from the bounded search RPC, caller-supplied query only after sanitize/trim/cap); anon/authenticated table writes stay revoked. The helper and route are server-only and must never enter a client graph. Raw or body-selected tenant identity confers no authority. Search rows, service-role material, and provider bodies must never enter responses, logs, event payloads, or client bundles. No sibling route, helper, importer, re-export, generic service-role operation, table query, or additional RPC inherits authorization. The backend key inherently bypasses RLS; these controls constrain the approved call graph, not that capability. Remove the exception when the ingestion graph has a restricted worker role, or obtain explicit reapproval by the fixed expiry.
- **TEMPORARY SHIPPING QUOTE BOOKING ECONOMICS EXCEPTION (owner-approved 2026-09-06 in PR #3435; expires when booking economics move to a restricted worker role or on 2026-09-16, whichever comes first):** only authenticated, merchant-scoped booking/fulfillment call graphs that reach `apps/web/src/lib/shipping/shipping-quote-booking-economics.ts` may construct the branded client through `apps/web/src/lib/shipping/server-shipping-quote-booking-economics-client.ts`, and only after merchant auth succeeds. The privileged client is limited to the exact `get_shipping_quote_booking_economics` RPC. The helper and call graphs are server-only and must never enter a client graph. No raw or body-selected tenant identity, sibling route, generic service-role operation, table query, additional RPC, importer, or re-export inherits authorization. Internal tariff/margin values, service-role material, and provider bodies must never enter responses, logs, event payloads, or client bundles. The backend key inherently bypasses RLS; these controls constrain the approved call graphs, not that capability. Remove the exception when the restricted worker role is available, or obtain explicit reapproval by the fixed expiry.
- **TEMPORARY RECEIPT LOGIN-HINT EXCEPTION (proposed 2026-10-21 in PR #3580; owner approval is recorded by merging that PR; expires when the login-hint graph moves to a restricted worker role or on 2027-01-21, whichever comes first):** only the token-scoped call graph rooted at `apps/web/src/app/api/storefront/receipts/claims/[token]/login-email/route.ts` may resolve the recipient address through `apps/web/src/lib/receipts/server-login-hint-client.ts#callReceiptClaimLoginHintRpc`, and only after claim-token and query validation succeed. The wrapper is the sole importer of the branded `createServiceClient('receipt-login-hint')` client and exposes only the single `get_receipt_claim_login_hint` RPC with the hashed token; the raw address is masked by `loadReceiptClaimLoginEmailHint` before responding, and the anon preview payload never carries it. The helper and route are server-only and must never enter a client graph. No sibling route, helper, importer, re-export, generic service-role operation, table query, or additional RPC inherits authorization. The recipient address, service-role material, and provider bodies must never enter responses beyond the masked hint, logs, event payloads, or client bundles. The backend key inherently bypasses RLS; these controls constrain the approved call graph, not that capability. Remove the exception when the login-hint graph has a restricted worker role, or obtain explicit reapproval by the fixed expiry.
- **TEMPORARY IN-APP FEEDBACK EMAIL EXCEPTION (owner-approved 2026-10-30 in the PR #3852 conversation; expires when platform email delivery auditing moves to a restricted worker role or on 2027-01-30, whichever comes first):** only the authenticated call graph rooted at `apps/web/src/app/api/feedback/route.ts` may reach the admin client, and only through the audited sender `apps/web/src/lib/feedback/send-feedback-report-email.ts#sendFeedbackReportEmail` into the shared `apps/web/src/lib/zeptomail.ts#sendEmail`, whose sole privileged use is its existing email delivery-attempt audit. The sender may run only after authentication, CSRF validation, Zod validation, merchant resolution through `getMerchantForApiRequest`, the per-user rate limit, and a successful insert of the report under the caller's own RLS session; the report row is never written or read with a privileged client. The recipient is the fixed constant `FEEDBACK_INBOX_EMAIL` (support@usebaci.com); request input never selects a recipient or sender. The request may name the store the app is showing (`merchantId`), owner-approved 2026-11-19, but that value confers no authority: `getMerchantForApiRequest` must confirm the caller owns or is staff of that store, and an inaccessible store is refused before any insert or send. The exact permitted import paths are pinned in `apps/web/src/lib/events/event-pipeline-feedback-credential-paths.ts` and `eventPipelineAdminImporters`. The route, sender, and helpers are server-only and must never enter a client graph. No sibling route, helper, importer, re-export, generic service-role operation, table query, or additional RPC inherits authorization. Service-role material, ZeptoMail credentials, and provider bodies must never enter responses, logs, event payloads, or client bundles. The backend key inherently bypasses RLS; these controls constrain the approved call graph, not that capability. Remove the exception when email auditing has a restricted worker role, or obtain explicit reapproval by the fixed expiry.
- **NEVER** modify `proxy.ts` without explicit approval — it handles auth, CSRF, rate limiting, and custom domains. A bug here breaks everything.
- **NEVER** use `dangerouslySetInnerHTML`. Use the sanitization utilities in `lib/sanitize*.ts`.
- **NEVER** edit existing migration files in `supabase/migrations/`. Migrations are append-only.
- **NEVER** add manual `React.memo`, `useCallback`, or `useMemo` — React Compiler handles memoization.
- **NEVER** add ESLint config files or plugins — we use Biome exclusively.
- **NEVER** use npm or yarn — this is a pnpm monorepo. Use `pnpm turbo <command>`.
- **NEVER** consume Vercel build minutes from Codex by running cloud-building deploy commands such as `vercel`, `vercel --prod`, or `vercel deploy --prod` without `--prebuilt`. Production deploys must use a local/prebuilt CI build and finish with `vercel deploy --prebuilt --prod`; the default runner is the VPS prebuilt flow on `bassey@82.29.190.219`, but owner-approved emergency fallback may use a GitHub-hosted runner for the same prebuilt flow. `vercel inspect` and `vercel logs` are allowed for status/debugging.
- **NEVER** use `select('*')` — always select specific columns.


## ALWAYS Do

- **ALWAYS** validate API inputs with Zod before any database operation.
- **ALWAYS** check auth (`supabase.auth.getUser()`) as the first operation in protected API routes.
- **ALWAYS** add RLS policies when creating new database tables.
- **ALWAYS** run lint and typecheck for the affected packages after writing or modifying code (see "Local Runs vs CI"); CI's Quality Gate runs on every PR.
- **ALWAYS** include a regression test when fixing a bug — the test must reproduce the exact failing condition.
- **ALWAYS** follow the Boy Scout Rule: when editing a file over 300 lines, extract the logic you touched into smaller files (hooks, utils, sub-components, schemas). Don't refactor the whole file — just leave it better than you found it.

## High-Risk Areas

- The `payments/webhook` routes process real money. Triple-check any changes.
- The `src/ai/` directory has per-user rate limits. Respect them in any modifications.
- `proxy.ts` is the middleware — auth, CSRF, rate limiting, custom domains all flow through it.



<!-- Source: .ruler/02-code-standards.md -->

# Code Standards

## Modularization

- One component, hook, or utility per file. Max 300 lines per file.
- Extract shared logic into `packages/shared/src/`.
- Move inline Zod schemas to the `schemas/` directory.
- Consolidate duplicated patterns into shared utilities in `lib/`.
- App-specific code stays in its app (`apps/web/`, `apps/mobile-admin/`, `apps/mobile-storefront/`).

## TypeScript

- Strict mode enabled. No `any` types — use `unknown` or explicit interfaces.
- Path alias: `@/*` maps to `./src/*`.
- Use `import type { X }` for type-only imports.
- Proper generics and type narrowing over type assertions.

## React & Next.js

- Server Components by default. Add `'use client'` only when needed (hooks, interactivity). Justify every directive.
- React Compiler is enabled — automatic memoization. Never add `React.memo`, `useCallback`, or `useMemo`.
- Use `next/image` with explicit `width`/`height` or `sizes` prop.
- Include loading and error states for data-fetching components.

## Theming

- Storefront components use CSS variables (`var(--store-primary)`, etc.). Never hardcode colors.
- Color definitions in `apps/web/src/app/globals.css`.
- Use themed components from `src/components/themed/`.

## Testing

- Vitest + React Testing Library for web and `apps/mobile-admin`; `apps/mobile-storefront` uses Jest + React Native Testing Library.
- Test files colocated with source: `MyComponent.test.tsx`.
- Test both success AND error paths.
- Use `screen.getByRole()` over `getByTestId()`.

## Quality Gate

Before submitting, lint, typecheck and tests must pass for the packages your change affects; CI's Quality Gate runs them for every PR. Locally, scope them as described in "Local Runs vs CI":
```bash
base=$(sh ci_scripts/quality-gate-affected-base.sh)   # empty output: run the full gate
env ${base:+TURBO_SCM_BASE=$base} pnpm turbo lint ${base:+--affected}        # Zero Biome errors
env ${base:+TURBO_SCM_BASE=$base} pnpm turbo run typecheck:local --concurrency=2 ${base:+--affected}   # Zero TypeScript errors
env ${base:+TURBO_SCM_BASE=$base} pnpm turbo test ${base:+--affected}        # All tests pass
```

## Code Review (CodeRabbit)

Before shipping or committing, run CodeRabbit AI review:
```bash
coderabbit review --agent -t uncommitted
```
- Fix all critical and high severity issues before committing.
- CodeRabbit reads your project rules automatically (CLAUDE.md, AGENTS.md).
- Use the `--agent` flag for structured, machine-readable findings (the old `--prompt-only` flag was removed from the CLI).



<!-- Source: .ruler/03-supabase.md -->

# Supabase Patterns

## Client Factories

Always use the correct client for the context:

```typescript
// Server-side (API routes, Server Components)
import { createClient } from '@/lib/supabase/server';
const supabase = await createClient();

// Client-side (Client Components)
import { createClient } from '@/lib/supabase/client';
const supabase = createClient();

// Admin operations (service role — server-only, NEVER in client bundles)
import { createClient } from '@/lib/supabase/admin';
const supabase = createClient();
```

## Query Patterns

```typescript
// BAD: select('*') fetches unnecessary data
const { data } = await supabase.from('products').select('*');

// GOOD: Select only needed columns
const { data } = await supabase.from('products').select('id, name, price, image_url');
```

- Always handle `.error` on every Supabase response.
- Use `.single()` vs `.maybeSingle()` correctly.
- Scope queries to authenticated user: `.eq('merchant_id', user.id)`.

## RLS Policies

Every new table must have Row-Level Security enabled:

```sql
ALTER TABLE table_name ENABLE ROW LEVEL SECURITY;

-- Merchants see only their own data
CREATE POLICY "merchants_own_data" ON table_name
  FOR ALL USING (auth.uid() = merchant_id);

-- Public storefront data (anonymous read)
CREATE POLICY "public_read" ON products
  FOR SELECT USING (true);
```

## Migrations

- Path: `supabase/migrations/YYYYMMDDHHMMSS_descriptive_name.sql`
- Use `IF NOT EXISTS` / `IF EXISTS` for safety.
- Append-only — NEVER edit existing migration files.
- Always add indexes on foreign keys.



<!-- Source: .ruler/04-api-routes.md -->

# API Route Patterns

## Standard Pattern

Every protected API route follows this structure:

```typescript
import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { z } from 'zod';

const schema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
});

export async function POST(request: NextRequest) {
  // 1. Auth check FIRST
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // 2. Validate input with Zod
  const body = await request.json();
  const result = schema.safeParse(body);
  if (!result.success) {
    return NextResponse.json({ error: 'Invalid input', details: result.error.flatten() }, { status: 400 });
  }

  // 3. Process request with scoped query
  const { data, error } = await supabase
    .from('table')
    .select('id, name')
    .eq('merchant_id', user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}
```

## Anti-Pattern

```typescript
// BAD: No auth check, no validation, unscoped query
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data } = await supabase.from('orders').select('*');
  return NextResponse.json(data);
}
```

## Requirements

- Auth check as first operation in all protected routes.
- Zod validation on all request bodies.
- CSRF token validation on POST/PUT/DELETE/PATCH.
- Consistent error shape: `{ error: string, code?: string }`.
- Response data scoped to authenticated user.



<!-- Source: .ruler/05-security.md -->

# Security

## Input & Output

- Sanitize user-generated content with `lib/sanitize*.ts`. Never use `dangerouslySetInnerHTML`.
- Validate all API inputs with Zod schemas before any database operation.
- CSRF tokens required for non-GET API requests.

## Secrets

- Service role key NEVER in client bundles — check `NEXT_PUBLIC_` variables.
- No API keys, passwords, or tokens in source code.
- Do not commit `.env*` files.

## Payments

- Webhook signature verification (HMAC-SHA256) for Korapay/Paystack/Kuda.
- Fail-closed pattern: reject if webhook secret is missing.
- Idempotent payment processing.
- Amount validated server-side — never trust client.

## Middleware (proxy.ts)

- Rate limiting on API routes.
- CSRF protection (token validation).
- Auth session refresh.
- Custom domain routing.
- Do NOT modify without explicit approval.

## Protected Files

Do not modify without explicit approval:
- `proxy.ts` — middleware
- `src/config/business-types.ts` — business type source of truth
- `supabase/migrations/*` — existing migration files
- `.env*` files



<!-- Source: .ruler/06-architecture.md -->

# Architectural Decisions

## ADR-001: Supabase over Firebase
We use Supabase for PostgreSQL, RLS, and open source. Do NOT suggest migrating to Firebase or adding Firebase SDK.

Owner-approved exception (2026-12-04). The Ogabassey mobile-storefront quiz bridge may link `FirebaseAppCheck` on iOS and `firebase-appcheck-playintegrity` on Android solely to mint limited-use App Check tokens for quiz attestation. This approval covers those two native libraries and the quiz bridge. Follow the `docs/runbooks/quiz-edge-admission.md` before enabling live admission.

## ADR-002: Biome over ESLint
We migrated from ESLint to Biome. Do NOT add `.eslintrc` files or suggest ESLint plugins.

## ADR-003: Server Components by Default
All new components should be Server Components unless they need interactivity. Justify every `'use client'` directive.

## ADR-004: React Compiler for Memoization
React Compiler is enabled. Do NOT add manual `React.memo`, `useCallback`, or `useMemo`.

## ADR-005: pnpm + Turborepo
This is a pnpm monorepo. Do NOT use npm or yarn. Use `pnpm turbo <command>` for build/lint/test.

## ADR-006: Theming via CSS Variables
Merchant brand colors use CSS variables (`var(--store-primary)`, etc.). Never hardcode colors in storefront components.

## Key Contexts

- `AuthContext` — User authentication state
- `ProductContext` — Product catalog management
- `StorefrontContext` — Storefront data
- `CustomerAuthContext` — Customer auth (separate from merchant)

## Key Hooks

- `useMerchant()` — Merchant data, permissions, staff
- `useCart()` — Shopping cart state
- `useAuth()` — Authentication state
- `useLoyalty()` — Loyalty program
- `useMerchantFeatures()` — Feature flags

## Important Files

- `docs/PRODUCT_FEATURES.md` — Canonical product capability catalog across web, mobile-admin, mobile-storefront, and API (also check `apps/web/src/config/platform-features.ts`)
- `proxy.ts` — Request middleware (auth, rate limiting, domains)
- `src/env.ts` — Environment variable management
- `src/config/business-types.ts` — Business type configuration (single source of truth)
- `next.config.ts` — Next.js configuration
- `biome.json` — Linter/formatter config



<!-- Source: .ruler/07-testing.md -->

# Testing & Modularity Enforcement

## Mandatory Test Coverage

Every new or significantly modified file MUST have a colocated test file:

| Source File | Test File |
|-------------|-----------|
| `MyComponent.tsx` | `MyComponent.test.tsx` |
| `useMyHook.ts` | `useMyHook.test.ts` |
| `my-util.ts` | `my-util.test.ts` |
| `route.ts` (API) | `route.test.ts` |
| `my-schema.ts` (Zod) | `my-schema.test.ts` |

### What Requires Tests

- **New components** — render, interactions, loading/error states
- **New hooks** — state transitions, error handling, context integration
- **New utilities/helpers** — all input variations, edge cases
- **New API routes** — auth (401), validation (400), success (200), errors (500)
- **New Zod schemas** — valid parsing, each validation rule, boundary values
- **Bug fixes** — a regression test proving the fix works (see Regression Tests section below)

### What Does NOT Require Tests

- Pure type files (`types/*.ts`) with no runtime logic
- Configuration files (`config/*.ts`) that only export constants
- Re-export barrel files (`index.ts`)
- CSS/style-only changes
- Documentation-only changes

## Test Quality Standards

- **AAA pattern**: Arrange, Act, Assert — in that order, clearly separated
- **Descriptive names**: `it('returns 401 when user is not authenticated')` not `it('works')`
- **Both paths**: Every test suite covers success AND error/edge cases
- **No implementation details**: Test behavior, not internal state or method calls
- **No flaky tests**: No `setTimeout`, no random data, no network calls without mocks
- **Prefer role queries**: `screen.getByRole('button', { name: 'Submit' })` over `getByTestId`

## Regression Tests (Bug Fixes)

**MANDATORY**: Every bug fix MUST include a regression test. Regression tests differ from feature tests — they prove a specific bug cannot recur.

### Requirements

1. **Reproduce first** — Write a test that would FAIL against the buggy code, proving the bug exists.
2. **Pass after fix** — The same test PASSES once the fix is applied.
3. **Target the exact condition** — Test the specific input, state, or edge case that triggered the bug. Keep it minimal.
4. **Descriptive naming** — Include bug context in the test name:
   - `it('does not crash when product price is zero')`
   - `it('handles empty merchant_id without throwing')`
   - `it('sanitizes script tags in SVG receipt content')`

### Structure

```typescript
describe('bugfix: [brief description of what was broken]', () => {
  it('[correct behavior] when [condition that triggered the bug]', () => {
    // Arrange: Set up the exact conditions that triggered the bug
    const input = { price: 0, quantity: 1 }; // the edge case

    // Act: Perform the action that previously failed
    const result = calculateTotal(input);

    // Assert: Verify correct behavior (not the old broken behavior)
    expect(result).toBe(0);
  });
});
```

### Feature Tests vs Regression Tests

| | Feature Tests | Regression Tests |
|---|---|---|
| **When** | Writing new code or adding functionality | Fixing a bug |
| **Purpose** | Verify new behavior works as designed | Verify a specific bug does NOT recur |
| **Scope** | Broad — cover happy path, edge cases, error states | Narrow — test only the exact failing scenario |
| **Naming** | Describes expected behavior | Describes what was broken and is now fixed |
| **Required for** | New components, hooks, utils, API routes, schemas | Every bug fix, no matter how small |

### Anti-Patterns

```typescript
// BAD: Regression test that doesn't test the actual bug condition
it('works correctly', () => {
  expect(calculateTotal({ price: 10, quantity: 2 })).toBe(20); // normal case, not the bug
});

// GOOD: Regression test targeting the exact edge case
it('returns 0 when price is zero instead of NaN', () => {
  expect(calculateTotal({ price: 0, quantity: 5 })).toBe(0); // the actual bug condition
});
```

## Modularity Rules

These rules apply to ALL code written by ANY agent:

- **One export per file**: Each file has a single primary export (component, hook, utility, schema)
- **Max 300 lines**: If a file exceeds 300 lines, split it. Extract sub-components, helpers, or constants
- **No God components**: A component doing 3+ unrelated things must be split
- **Shared logic → packages/shared/**: If 2+ apps use the same logic, extract it
- **Schemas → schemas/ directory**: No inline Zod schemas in components or API routes
- **Constants → dedicated files**: No magic strings/numbers. Extract to `config/` or `constants/`
- **Hooks for side effects**: Complex `useEffect` logic should be extracted into custom hooks

## Pre-Completion Checklist

Before marking any task as complete, verify:

1. New source files have colocated test files
2. Tests pass for the affected packages: `base=$(sh ci_scripts/quality-gate-affected-base.sh); env ${base:+TURBO_SCM_BASE=$base} pnpm turbo test ${base:+--affected}` (CI's Quality Gate runs the tests for every PR)
3. No files exceed 300 lines
4. No duplicated logic across files (extract to shared)
5. All exports are typed (no implicit `any`)

## Local Runs vs CI

Many agents share one Mac, and CI's Quality Gate already runs lint, typecheck and tests for every PR, with its own affected and targeted selection. Locally:

- On macOS/Linux with Python 3, use `pnpm turbo run typecheck:local --filter=@baci/web --concurrency=2` (substitute the affected package). For multiple packages use the affected scope below. If it would select the full repository, prefer explicit filters for local feedback and leave comprehensive validation to CI.
- Turbo reuses successful results across worktrees. Concurrent identical tasks block on a shared file lock and receive the owner's exit status. Keep the default cache, wait for completion without polling, and never repeat a successful unchanged check or run raw root tsc as a follow-up. Independent worktrees can continue. Local checks resolve the package compiler, use two TS7 checkers and separate per-config incremental files for no-emit checks. Use the original scoped typecheck on systems without POSIX file locking.
- Run the tests your change touches: each new or changed test file, failing first and then passing.
- For broader checks, use the affected scope: `base=$(sh ci_scripts/quality-gate-affected-base.sh)`, then `env ${base:+TURBO_SCM_BASE=$base} pnpm turbo <lint|typecheck:local|test> ${base:+--affected}`. When the helper prints nothing (no `origin/main` merge base, `QUALITY_GATE_FULL=1`, a change outside the `apps/<name>/` and `packages/<name>/` workspaces such as a migration or a file directly under `apps/`, a change inside a nested workspace listed in `pnpm-workspace.yaml`, or a changed file whose old or new path another workspace names; Markdown outside those folders is exempt unless a file in them names it), this runs the full task, and the `env` prefix leaves `TURBO_SCM_BASE` unset instead of exporting an empty value. The helper checks literal paths only: imports between packages are covered by Turbo's own package graph, but a path built at run time goes undetected, and CI's Quality Gate still runs on every PR. Plain `--affected` compares against the local `main` branch, which is often stale and selects every package.
- Do not run full monorepo suites locally unless a task requires it, and never in a loop or in parallel with another full run.
- The Claude and Codex Stop hooks use this affected scope automatically. Set `QUALITY_GATE_FULL=1` to force the full gate.
