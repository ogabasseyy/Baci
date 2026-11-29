# `@baci/storefront-compiler` (Phase 0 Spike — PR 1)

Isolated static compiler and `workerd` (Miniflare) data-plane benchmark harness for Baci's Open Agent Storefront Platform.

## Responsibilities
1. **Closed-Graph Static Compilation (`compileStorefrontWorker`):**
   - Compiles agent-authored React 19 + TypeScript + Tailwind CSS v4 storefront manifests into:
     - `worker.mjs` (Cloudflare Workers for Platforms SSR module with `bindings: []` — zero bindings so all subrequests pass through Baci's Outbound Worker).
     - `client.<hash>.js` (`<= 150 KiB` gzipped hydration bundle).
     - `styles.<hash>.css` (`<= 50 KiB` gzipped Tailwind v4 programmatic CSS).
   - Never evaluates merchant code during compilation; blocks `node:*`, `cloudflare:*`, URL imports, `../` path traversal, absolute paths, undeclared packages, banned `react-dom/client` / `react-dom/server*` subpaths, external CSS `@import`/`@plugin`, and undeclared `/assets/*` references.
2. **Origin-Separated Runtime Capability Isolation (Hydrogen / Oxygen Model):**
   - **Edge SSR (`worker.mjs`):** Runs inside a zero-binding V8 isolate behind the platform Outbound Worker (`merchant_id` bound from dispatch params) with a runtime SSR `try/catch` error boundary and `frame-error.<hash>.js` notification.
   - **Browser Client (`client.<hash>.js` + HTTP CSP + Origin Separation):**
     - Document CSP (`default-src 'none'`, `script-src 'self'`, `connect-src`, `webrtc 'block'`, `worker-src 'none'`, `form-action 'none'`, `frame-src 'none'`, `object-src 'none'`, `base-uri 'none'`) enforces script, network, WebRTC, worker, frame, and form-submission boundaries at the browser engine level.
     - **Framed storefronts (`composable` & Studio preview):** Execute inside an opaque `null` origin enforced by both `<iframe sandbox="allow-scripts">` and HTTP `Content-Security-Policy: sandbox allow-scripts` (zero cookie/storage access, no top-frame/popup navigation), communicating with Baci's host shell (`*.usebaci.com` / verified custom domains) strictly over `MessagePort`.
     - **Standalone edge storefronts (`full-code`):** Execute exclusively on dedicated cookieless, per-merchant storage-isolated edge origins (`https://<merchantSlug>.mybaci.store` or `https://<preview>.baci-preview.com`) — never on `usebaci.com`, `*.usebaci.com`, or Next.js application origins where authenticated customer/merchant cookies, storage, and `/api/*` endpoints reside. Pre-checkout carts use `localStorage` Bearer proofs against `https://api.usebaci.com` (`Credentials: false`) and hand off checkout to `https://<merchantSlug>.usebaci.com/cart#handoff=<token>&hid=<id>`.
3. **Host-Specific Container Isolation Profiles (`container-profiles.ts`):**
   - Expresses compiler limits in both `runsc`/Docker cgroup flags and Cloudflare Containers instance types, deriving the hard `SIGKILL` timeout (`max(5 * p95, 5000ms)`) from measured p95 compile latency.
4. **Ogabassey-Scale `workerd` SSR & Generation-Churn Benchmarks (`run-phase0-benchmarks.ts`):**
   - Executes compiled User Workers inside `workerd` via `Miniflare` against a 2,000-product catalog, verifying true HTTP `404` responses on unknown categories/products, Outbound tenant-binding enforcement, anon `cost_price` containment, and comparing single-`generation` vs split `catalog_structure_generation` + `availability_generation` cache hit ratios across `0, 2, 12, and 60` inventory writes/min.
