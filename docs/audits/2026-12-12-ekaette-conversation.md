# Ekaette conversation audit, 12 December 2026

## Decision

Route storefront, Santa and Chatwoot turns through orchestrateEkaetteTurn. The channel supplies the capability for chat, name collection, checkout or delivery confirmation. A checkout action requires an authenticated cart session and a matching conversation. The name step accepts only an assistant-authored prompt marker. Give the model a typed description of the current choices and let it pick a read-only operation. Keep catalog verification, tenant checks, authorization and transactional steps in application code. A new model alone cannot repair a discarded decision.

This follows the incremental approach in [OpenAI's agent guide](https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/) and [Anthropic's workflow guidance](https://www.anthropic.com/research/building-effective-agents). The memory design borrows the idea of conversation checkpoints from [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence). It uses the existing Redis client.

## What changed in Baci

- The website's direct chat, iOS and the Chatwoot shopping adapter use `orchestrate-shopping-turn.ts`. The planner receives the same JSON Schema that validates its decisions. Previously a null storage field could discard an otherwise valid plan and silently invoke a different interpreter.
- An unchanged selection is a read by index. The model can identify an earlier choice without reconstructing configuration, quoting a price or repeating the question. A missing index for multiple choices prompts clarification. A conflicting amount or configuration gets at most one consistency check within the original deadline. Catalog execution checks the listing again, including a stored product ID when available.
- Inspection advice uses a bounded set of approved checks. It preserves the selection. Those answers can still sound repetitive. No conversational text grants an order, payment or stock change.
- The earlier privacy classifier combined words across sentences. Checkout now uses the structured Chatwoot step and a separate decision for a product interruption. Contact answers are removed before trimming history. Older untyped prompts still need a text safeguard. The email minimizer covers shopping requests in the Chatwoot adapter.
- Redis stores immutable shopping preferences and catalog IDs for 30 minutes. Direct clients return a random opaque handle scoped to the store. Chatwoot additionally scopes it by conversation. Handles are bearer references to shopping preferences only. Never put customer records or checkout authorization in them. If writing fails, the existing preference format remains available and requires revalidation. Independent guest sessions are never linked automatically.
- In the web Options failure, pointer down hit the newsletter backdrop and pointer up reached the chat iframe. The newsletter yields when the widget opens.

## Remaining risks found in the scan

| Area | Observed behavior | Next verification |
| --- | --- | --- |
| Phone parsing and catalog | `should-defer-phone-intent.ts`, `ogabassey-phone-options.ts` and `preserve-shopping-budgets.ts` still use text patterns for new selections, comparisons and degraded operation. | Test changes of topic, negation, multiple ceilings and specs alongside real accessory orders. Require evidence for individual changed fields. |
| Other service paths | The planner routes orders, checkout, handoff, delivery and payment help. Bargaining, seasonal offers, cart changes and general support use specialist handlers. A missing decision still allows legacy order navigation. | Measure fallback rate and rejected decisions per channel without retaining raw conversations. |
| Chatwoot widget checkout | At widget revision `4e415c6a8`, `EkaetteCheckoutContact.vue` accepts a 5 to 300 character response as an address at the home address step. `EkaetteEmploymentConversation.vue` extracts the first day-like integer. | Test questions mid-form, multiple dates and corrections. Confirm ambiguous values before saving. This Baci change does not update that separate widget repository. |
| Standalone Ekaette | In `app/agents/callbacks.py` at `db90960`, the numeric price warning can match a model number. It logs a warning. It does not price the Baci cart. | Distinguish currency claims from numeric specifications in that repository's evaluations. |
| Model boundaries | An omitted budget, a timeout, or the wrong comparison criterion can still occur. A local amount parser verifies values, but the planner can interpret an inclusive limit as strict. | Test exact ceiling prices separately. Repeat blind trials after model changes. |

## Evidence and limits

The opt-in `live-comparison.test.ts` rotates provider order across synthetic decisions. On the 21-case run before the last amount-context change, Sol with reasoning off scored 20/21 at a median 1,097 ms. Luna with low reasoning scored 20/21 at 1,279 ms. Luna with reasoning off scored 18/21 at 798 ms. Sol timed out once. Both Luna settings missed a Pidgin limit. These are interpretation results, not conversion rates or end-to-end response times. Ekaette now requests Sol with reasoning effort set to none. The quiz and device grading model settings stay unchanged.

After adding numeric evidence, 21 local adapter turns using live model calls, public catalog reads and isolated Redis passed. Both paths retained a yellow 128 GB iPhone 11 across inspection advice, a red case aside and informal follow-ups. A ₦300,000 ceiling narrowed the price range to the used ₦284,090.91 offer. The direct path also compared two phones, asked for clarification and returned the second phone. This harness stubbed rate admission and did not send messages to a production inbox.

Desktop Chrome and mobile WebKit used the live storefront with the popup fix applied locally. Both selected 256 GB and retained it on reopen. The iOS simulator exercised a local chat backend, selected product, cart, guest checkout and return to cart. The test item was removed. No order or payment was made. The simulator and browser runs preceded the final planner refinements. Production deployment, inbox delivery and completed transactions remain separate checks.

## Service and checkout checks

The checkout interpreter can propose one action for the active step. The server checks offered codes and requires evidence for salary, payday and employer. A question or ambiguous value pauses the step. A structured handoff uses the verified merchant, inbox, origin and conversation. Staff notification follows a successful queue move. The direct storefront offers a contact link because it has no authenticated Chatwoot conversation.

The December 12 simulator run opened the yellow 128 GB iPhone 11 after a discussion of inspection risks, entered guest checkout, backed out and resumed. A wrong cart thumbnail exposed a hydration bug. The corrected thumbnail, configuration and total survived an app restart. The test cart was emptied. Queue moves were tested with simulated Chatwoot responses. No customer was transferred and no payment was submitted.
