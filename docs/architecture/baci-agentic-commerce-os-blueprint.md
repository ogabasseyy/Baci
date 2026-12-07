# Baci Agentic Commerce OS — Strategic Architecture Blueprint (v3 — Frozen)

> [!IMPORTANT]
> **Core Platform Strategy:** Make Baci the **commerce operating layer** that any authorized agent can operate. Baci owns the commerce operations, permissions, business context, approvals, deterministic automations, and execution history. Merchants choose the intelligence that operates them—Baci's in-app CEO & Department assistants, their own BYOK provider, or an external always-on agent (**OpenClaw, Muse, Dot, Claude, ChatGPT**).
>
> **Document Suite:** This frozen blueprint defines platform strategy and boundaries. Next artifacts to maintain alongside implementation:
> 1. **Capability Catalog** (detailed admin screen → capability → webhook map, eventually generated from the registry)
> 2. **Authorization & Delegation Specification** (identity, per-surface policies, delegated approvals, step-up auth)
> 3. **Automation & Outbox Specification** (rules, schedules, lifecycle controls, transactional outbox)
> 4. **Agent Integration Guide** (Remote MCP, OAuth, webhooks, verified wake-up adapters)
> 5. **Evaluation & Security Suite** (Ogabassey workflows, adversarial prompt-injection tests, latency & cost)

---

## 1. Current Baseline (Verified Repo & PR State)

1. **Pilot PR #4632 (`feat/phase1-agentic-generative-ui`):** Ready-for-review pilot PR implementing 12 RBAC-filtered tools (`apps/web/src/lib/merchant-agent/build-tools.ts`), server-sealed `merchant_agent_approvals`, `@json-render/react-native` UI, backup-key failover safety, and a merchant pilot allowlist.
2. **Builder Remote MCP (`apps/web/builder-mcp-server/` + `apps/web/src/schemas/builder-implemented-tools.ts`):** Already implements **8 tools** (`list_storefronts`, `get_storefront_status`, `create_storefront_draft`, `update_storefront_draft`, `get_storefront_operation`, `apply_storefront_operation`, `preview_storefront`, `publish_storefront`) with OAuth/JWKS verification, async operation tracking, MCP Apps UI widgets, and dedicated owner-approval enforcement on `publish_storefront`.
3. **Storefront / Shopper MCP & UCP (`apps/web/mcp-server/`)** and **existing Baci Outbox patterns** (order-notification & payment-transfer outboxes).

---

## 2. System Architecture: Universal Capability Execution Gateway

Every surface—**Baci Admin**, **External MCP**, **Deterministic Automations**, and **Voice Assistants**—routes through **one Universal Capability Execution Gateway** so spending limits, subscriptions, permissions, approvals, audit logs, and outbox events are enforced identically everywhere:

```mermaid
flowchart TD
    A["Baci Admin\n(Single Orchestrator + CEO Dept Drawer + GenUI)"] --> E
    B["External Always-On Agents\n(Remote MCP: OpenClaw, Muse, Dot, Claude, ChatGPT)"] --> E
    C["Deterministic Automations\n(Scheduled & Event-Driven Rules)"] --> E
    D["OS Voice Assistants\n(Phase 7: Siri App Intents / Android AppFunctions)"] --> E

    E["Universal Capability Execution Gateway"] --> F["Identity, Tenant & Branch Validation"]
    F --> G["Per-Surface Permissions & Exposure Policies\n(Deny-by-Default)"]
    G --> H["Entitlements, Quotas & Atomic Spending Limits\n(Baci-Funded | Merchant-Funded Fail-Closed | Hybrid)"]
    H --> I{"Approval or Step-Up\nRequired?"}
    I -->|Yes| J["Delegated Approval Engine\n(Proposer != Approver + Resource State Check)"]
    I -->|No| K["Shared Baci Commerce Services\n(Sync or Async Operation Runner)"]
    J --> K
    K --> L["Immutable Audit History"]
    K --> M["Transactional Event Outbox\n(Drives Automations & Signed Webhooks)"]
```

- **Single Orchestrator First:** Keep the **Left-Edge Swipe CEO Department Drawer** UX, backed by **one orchestrator** that resolves intent + active department context to dynamically load authorized tools, instructions, and **tool-driven deterministic UI cards**. Defer specialized subagents until evals prove measurable gains.
- **Shared Commerce Services:** Business operations remain in shared server-side services used by Web Admin, Mobile Admin, and AI alike—no parallel AI backend.

---

## 3. Canonical Capability Contract (Per-Surface & Async-Aware)

Every capability declares explicit **per-surface policies** (undefined surfaces default to **denied**), independent **step-up authentication** vs **approval** controls, and **sync vs async** execution metadata:

```typescript
interface SurfacePolicy {
  enabled: boolean;
  permissions: Permission[];
  approval: ApprovalPolicy;           // 'none' | 'merchant_approval' | 'delegated_approval'
  autonomy: AutonomyPolicy;           // 'never' | 'merchant_allowlist' | 'always_read'
  authentication: AuthenticationPolicy; // 'session' | 'scoped_oauth' | 'step_up_2fa'
  outputPolicy: DataExposurePolicy;   // 'full' | 'redacted_pii' | 'summary_only'
}

interface MerchantCapability {
  id: string;
  version: number;
  department: Department;
  inputSchema: ZodSchema;
  outputSchema: ZodSchema;
  surfaces: Partial<Record<'baci_admin' | 'external_mcp' | 'voice_assistant' | 'automation', SurfacePolicy>>;
  risk: 'low' | 'medium' | 'high' | 'restricted';
  effect: 'read' | 'draft' | 'propose' | 'execute';
  execution: {
    mode: 'sync' | 'async';           // Async for bulk imports, catalog enrichment, large reports/reconciliation
    cancellable: boolean;
    supportsProgress: boolean;
    supportsPartialResults: boolean;
  };
  idempotency: IdempotencyPolicy;
  auditPolicy: AuditPolicy;
}
```

*Async capabilities follow Baci's existing Builder MCP operation pattern (`submit` → `operation_id` → `get_operation` progress/result).*

### Selective Surface Exposure Matrix ("Register Once. Expose Selectively.")

| Capability Class | Baci Admin | External MCP | Voice Assistant | Automation |
| :--- | :---: | :---: | :---: | :---: |
| View sales summary / daily briefing | Yes | Scoped | Authenticated | Yes (scheduled) |
| Check stock / serialized counts | Yes | Scoped | Yes | Yes (threshold) |
| Propose price or stock change | Merchant approval | Scoped + delegated approval | Limited | No |
| Send payment reminder | Merchant approval | Scoped (delegated or allowlist) | Limited | Approved rule |
| Approve refund | Merchant approval + **Step-up 2FA** | **Denied** | **Denied** | **Denied** |
| Change payout bank / settlement | Merchant approval + **Step-up 2FA** | **Denied** | **Denied** | **Denied** |
| Grant staff permissions | Owner-only + **Step-up 2FA** | **Denied** | **Denied** | **Denied** |
| Retrieve or paste raw credentials | **Denied** (secure form only) | **Denied** | **Denied** | **Denied** |

---

## 4. Security, Prompt Injection Defense & Merchant Business Memory

### A. Delegated External-Agent Approvals
When an external agent proposes an action that a merchant approves in Baci Admin (`proposer !== approver`), the approval record captures: `merchant_id`, `branch_id`, `proposing_agent_connection_id`, `authorizing_staff_id`, `approving_user_id`, exact action + `expected_resource_version`, `expires_at`, `execution_result`, and immutable audit history. Permissions, revocation, and resource state are re-verified at execution. Approval deep links **only open the review screen**.

### B. Zero-Secret-In-Chat Rule
> [!CAUTION]
> **Prohibited:** Pasting Meta CAPI tokens, payment keys, BYOK keys, OAuth secrets, bank credentials, or sensitive KYC records into any assistant conversation. Guided setup renders a **secure native/web credential form** and returns only an opaque reference + live validation status to the assistant.

### C. Prompt Injection Defense (Mandatory Phase 2 Gate)
Baci processes untrusted external content: **customer WhatsApp messages, supplier price lists, product descriptions, customer reviews, external agent requests, uploaded spreadsheets, and receipts**.
- External content is strictly **untrusted data**—it can never grant permissions, alter merchant policies, authorize actions, or override approval requirements (e.g., a supplier price list can only yield a validated proposal; its contents can never trigger auto-approval).
- **Adversarial prompt-injection testing** is a mandatory Phase 2 release gate.

### D. Structured Merchant Business Memory (3-Tier Authority Model)
Merchant operational preferences (preferred suppliers, category markup rules, minimum negotiation margins, default fulfillment branches, promo exclusions, preferred carriers, approval thresholds) live in a versioned, permissioned, audited profile shared safely across conversations and authorized external agents:

| Context Tier | Examples | Source of Authority |
| :--- | :--- | :--- |
| **Business Facts** | Stock levels, cost prices, order & payment history | Commerce database |
| **Business Policies** | Minimum negotiation margins, refund rules, approval thresholds | Merchant-approved configuration |
| **Conversational Preferences** | Preferred briefing format, tone, summary length | Editable assistant memory |

> [!WARNING]
> An assistant must **never** silently convert a conversational preference into an enforceable business policy.

---

## 5. Controlled Cost Architecture & Explicit BYOK Policies

Baci replaces "zero-cost" claims with **controlled, measurable inference & capability spending**, explicitly accounting for multi-step loops (`maxSteps: 5` in `stream-merchant-agent.ts`) and non-LLM infra (DB, queues, webhooks, storage, observability, messaging).

### Illustrative Multi-Step Inference Cost (`gemini-2.5-flash-lite`)
*Rates: \$0.10/1M in, \$0.01/1M cached, \$0.40/1M out; holding ~2k cached + 500 fresh in + 300 out per step:*

| Scenario | Cost / 1,000 Turns | 100,000 Merchants × 50 Turns/mo |
| :--- | :---: | :---: |
| 1 cached invocation | \$0.19 | \$950 / mo |
| 3 cached invocations | \$0.57 | \$2,850 / mo |
| 5 cached invocations | \$0.95 | \$4,750 / mo |
| 5 uncached invocations | \$1.85 | \$9,250 / mo |

### Three Explicit Billing Policies (Preventing BYOK Fallback Leaks)
- **`baci_funded`:** Uses Baci provider keys strictly within atomic per-merchant and platform budgets.
- **`merchant_funded` (Fail-Closed):** Uses **only** the merchant's encrypted BYOK key; platform fallback is explicitly disabled. Invalid/exhausted merchant keys incur **\$0 platform inference charges** and stop cleanly.
- **`hybrid`:** Prefers merchant BYOK; permits Baci-funded fallback only within an explicitly agreed allowance.

**Mandatory Spend Controls (Phase 2):** Atomic budget reservation before inference, post-execution actual token/cost reconciliation, per-merchant & platform-wide spending limits, tool/step/retry caps, per-capability cost reporting, emergency provider kill switches, and isolated, encrypted, revocable BYOK credentials.

---

## 6. Deterministic Automations & Hardened Outbound Webhooks

### A. Deterministic Automations (With Full Lifecycle Management)
AI drafts the rule → Merchant approves → Conventional workflow engine executes on schedule or event without recurring LLM inference. Because an approved rule is a **standing delegation of authority**, every automation enforces:
- **Controls:** Pause, resume, revoke, dry-run previews, execution history, versioning, and mandatory **reapproval after material changes**.
- **Runtime Guards:** Execution-time eligibility & staff-access re-checks (e.g., skip reminder if order was already paid or creator lost access), duplicate suppression across overlapping rules, recursion prevention, frequency & spending caps, provider-timeout reconciliation, and repeated-failure alerts/auto-pause.

### B. Transactional Event Outbox & Outbound Webhooks
- **Foundational Outbox in Phase 2:** Reuse Baci's existing order-notification / payment-transfer outbox patterns so every capability built in Phases 2–4 emits reliable, versioned domain events inside the same DB transaction.
- **Customer-Facing Webhooks in Phase 5:** Stable `event_id` across retries, per-subscription HMAC-SHA256 signing secrets with rotation, endpoint verification + SSRF protection, replay protection, delivery-time RBAC/revocation re-checks, minimal PII, configurable throttling/aggregation, merchant-visible delivery logs, and verified wake-up adapters per advertised integration (OpenClaw, Muse, Dot).

---

## 7. Revised 7-Phase Rollout & Pilot Acceptance Criteria

| Phase | Deliverable | Priority |
| :---: | :--- | :--- |
| **1** | **Stabilize PR #4632** (finish merge, add failover regression test, pass CI) & validate Ogabassey pilot | **Immediate** |
| **2** | **Canonical Capability Registry**, **Universal Execution Gateway**, per-surface authorization, **atomic spend controls**, **foundational transactional event outbox**, and **adversarial prompt-injection suite** | **Critical** |
| **3** | **CEO Department Drawer**, single orchestrator + tool-driven deterministic cards, **Merchant Business Memory**, and priority **Ogabassey workflows** *(Paste-to-Order, Daily CEO Briefing, Payment Recovery, Supplier Price Updates, Inventory Intelligence, Negotiation Assistant, Reconciliation Assistant)* | **High** |
| **4** | Scoped **Merchant Remote MCP** (extending 8-tool `builder-mcp-server`), **Delegated Approvals**, and **3-Policy BYOK** | **High** |
| **5** | **Merchant Deterministic Automations** (full lifecycle), **Outbound Webhook Subscriptions**, and delivery management | **High** |
| **6** | Expand full department capability coverage (Marketing, Care, Finance, Storefront) + verified external agent adapters | **Medium** |
| **7** | **Experimental On-Device Inference** (`@react-native-ai/apple`, `@react-native-ai/android`, `react-native-executorch`) + **Siri App Intents & Android AppFunctions** *(after measuring real merchant device RAM/OS distribution)* | **Experimental** |

### Pilot Acceptance Criteria (Required Before Broad Rollout)
| Area | Acceptance Criterion |
| :--- | :--- |
| **Authorization** | Zero cross-merchant or unauthorized branch access across all surfaces |
| **Approvals** | Zero unapproved consequential mutations; step-up auth enforced independently where required |
| **Idempotency** | Repeated execution cannot duplicate business actions |
| **BYOK** | Invalid merchant keys incur \$0 platform inference charges under `merchant_funded` mode |
| **Spending** | Concurrent requests cannot exceed atomically reserved budgets |
| **Automation** | Revoked rules cannot execute pending actions; paid/ineligible targets are skipped at execution |
| **Security** | Adversarial prompt-injection suite passes (untrusted content never escalates authority) |
| **Reliability** | Interrupted sync/async operations can be safely inspected and recovered |
| **Accuracy & Observability** | Representative Ogabassey workflows pass a maintained eval dataset; every consequential action is traceable to initiator and authorization |

---

## 12. V3 Review Implementation Notes (Companion Technical Spec Constraints)

These constraints are recorded from the V3 architecture review and apply to the companion technical specifications without reopening the frozen strategy:

1. **Separate trusted admin actions from AI actions:** Distinguish `admin_interactive` (merchant manually performing an action in the UI) from `admin_assistant` (in-app assistant proposing or invoking an action), alongside `external_mcp`, `automation`, and `voice_assistant`. For highly sensitive operations (such as settlement account or payout-bank changes), `admin_assistant` explains the flow and deep-links to the native admin screen rather than executing the mutation directly.
2. **Enforce spending at two checkpoints:**
   - **Before inference:** Enforce provider policy, token reservation, model eligibility, and fail-closed BYOK fallback rules before the first model invocation (a model call incurs spend even if it never invokes a capability).
   - **Before capability execution:** Enforce per-capability quotas and spending limits inside the Universal Capability Execution Gateway for expensive operations (messaging, enrichment, external APIs, and write actions).
