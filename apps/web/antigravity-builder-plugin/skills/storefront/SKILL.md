---
name: storefront
description: Create or edit a private Baci storefront, inspect saved drafts, or generate private previews using the connected merchant catalog.
---

Start with list_storefronts and get_experience_capabilities. Use the connected store and current draft identifiers from the results. If more than one store fits, ask which to use. Stop on an account mismatch. A read-only request must never modify a draft.

For a new design, use the available SDK and allowed packages to write custom code. Match the merchant’s products and brand. Give home, collection and product views working navigation. Preserve native Baci cart and checkout handoffs where available. Include mobile layouts, keyboard controls, image dimensions, empty states and accessible variant selection. Keep the main image eager and defer below-the-fold content. Avoid invented product data, external trackers and credentials.

Use the tool schemas and returned limits. For new source, begin an upload, send byte-accurate chunks, finalize it and adopt the upload with edit_experience. For an existing draft, read the affected files first and patch only requested files using the current digest and version. On conflict re-read before continuing. Reuse an idempotency key only for retries of the same operation.

Start a build once. Check its status and finalize when required. Reuse a current build for preview-only requests. Open preview_experience for a declared route and report the private link and expiry only to the merchant. Summarize verified changes and any missing evidence. Never claim the store is live or place an order. Keep publishing in Baci.
