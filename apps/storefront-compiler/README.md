# `@baci/storefront-compiler` (Phase 0 Spike — PR 1)

Isolated static compiler and `workerd` (Miniflare) data-plane benchmark harness for Baci's Open Agent Storefront Platform.

## Responsibilities
1. **Closed-Graph Static Compilation (`compileStorefrontWorker`):**
   - Compiles agent-authored React 19 + TypeScript + Tailwind CSS v4 storefront manifests into:
     - `worker.mjs` (Cloudflare Workers for Platforms SSR module with `bindings: []` — zero bindings so all subrequests pass through Baci's Outbound Worker).
     - `client.<hash>.js` (`<= 150 KiB` gzipped hydration bundle).
     - `styles.<hash>.css` (`<= 50 KiB` gzipped Tailwind v4 programmatic CSS).
   - Never evaluates merchant code during compilation; blocks `node:*`, `cloudflare:*`, URL imports, `../` path traversal, absolute paths, undeclared packages, banned `react-dom/client` / `react-dom/server*` subpaths, external CSS `@import`/`@plugin`, and undeclared `/assets/*` references.
2. **Runtime Capability Isolation (Server & Browser):**
   - **Edge SSR (`worker.mjs`):** Runs inside a zero-binding V8 isolate behind the platform Outbound Worker (`merchant_id` bound from dispatch params) with a runtime SSR `try/catch` error boundary and `frame-error.<hash>.js` notification.
   - **Browser Client (`client.<hash>.js` + CSP + Host Frame):**
     - Document CSP (`script-src 'self'`, `worker-src 'none'`, `form-action 'none'`, `frame-src 'none'`, `object-src 'none'`, `base-uri 'none'`) blocks inline scripts, `eval`/`new Function`, workers, nested frames, and native HTML form submissions at the browser engine level.
     - **Framed storefronts (`composable` & Studio preview):** Execute inside `<iframe sandbox="allow-scripts">` (opaque origin, no cookie/storage access, no top-frame/popup navigation). `CSP frame-ancestors` restricts embedding to Baci's host origins, the parent host's explicit `frame-src` CSP (`apps/web/src/lib/proxy/csp.ts`) blocks arbitrary external self-navigations before network fetch, `bindExperiencePort` (`++loads !== 1`) immediately destroys and unmounts the iframe on any reload/navigation, and `client.<hash>.js` locks `window.open` and intercepts DOM link/form clicks onto `MessagePort`.
     - **Standalone custom-domain storefronts (`full-code`):** Execute on a non-opaque `https://` origin where `client.<hash>.js` locks `window.open` and verifies an active W3C Navigation API (`window.navigation.currentEntry !== null`) `'navigate'` boundary before importing any merchant module (cancelling cross-origin, `/_baci/*`, and undeclared-route navigations, or failing closed if Navigation API events are unavailable/disabled).
3. **Host-Specific Container Isolation Profiles (`container-profiles.ts`):**
   - Expresses compiler limits in both `runsc`/Docker cgroup flags and Cloudflare Containers instance types, deriving the hard `SIGKILL` timeout (`max(5 * p95, 5000ms)`) from measured p95 compile latency.
4. **Ogabassey-Scale `workerd` SSR & Generation-Churn Benchmarks (`run-phase0-benchmarks.ts`):**
   - Executes compiled User Workers inside `workerd` via `Miniflare` against a 2,000-product catalog, verifying true HTTP `404` responses on unknown categories/products, Outbound tenant-binding enforcement, anon `cost_price` containment, and comparing single-`generation` vs split `catalog_structure_generation` + `availability_generation` cache hit ratios across `0, 2, 12, and 60` inventory writes/min.
