# Private builder preview relay

The browser loads ticket-bound preview output at
`https://baci-builder-output.ogabassey-ai.workers.dev`. The Worker relays GET
requests for `/resource/<ticket>/index.html`, its script and stylesheet, and
allowlisted asset paths to the fixed TLS origin
`https://builder-output-origin.usebaci.com`. The delivery listener validates the
ticket and session. The Worker and public Caddy origin accept GET only.
The secret-protected loopback listener can also answer HEAD diagnostics after
the same ticket and browser-context checks as GET. Preview launch runs on the authenticated builder host.

Asset URLs use an extensionless ID. The relay, manifest and vault accept IDs
of 1–80 lowercase ASCII letters, digits, or hyphens. Uploaded assets use a
64-character lowercase hexadecimal digest. The catalog preview uses
`catimg-<24 lowercase hexadecimal characters>` or `catimg-fallback`, with a
numeric suffix on collisions. The ticket still binds the exact asset path.
The relay checks response MIME and `nosniff`. It accepts uploaded PNG and WOFF2 assets
and the raster MIME types retained by the catalog fetcher: AVIF, GIF, JPEG,
PNG, and WebP.

The Contabo origin needs a dedicated DNS record and a valid TLS certificate.
Configure the origin-only Caddy virtual host to pass the dedicated
`X-Baci-Execution-Origin-Key` to the private delivery listener with Host `baci-builder-output.ogabassey-ai.workers.dev`. Supply the
same generated 32-byte base64url value through the Worker
`EXECUTION_ORIGIN_KEY` secret binding and the private listener’s systemd
credential. The Worker forwards only that key, the validated Fetch Metadata,
and the opaque browser Origin when present. The listener validates and removes
the key before delivery. The output
proxy intentionally passes this header for listener authentication. The broker
and web proxy routes strip it. Caddy rejects HEAD before proxying. Direct GET
without the key receives an empty 404 before ticket lookup. The Worker returns
the same empty, uncached 404 for a missing or malformed origin binding and
an invalid ticket.

The Worker serves HTML only for cross-site iframe navigation and requires the
document CSP to include `sandbox allow-scripts` and pin `frame-ancestors` to
`https://builder-mcp.usebaci.com`. Browser subresources must carry Fetch Metadata matching the
requested resource. CORS requests must also send the sandbox's opaque Origin.
Fetch Metadata restricts browser request context. The delivery ticket and live
session checks authorize the read. Each URL is a bearer credential for one
resource path and one preview binding. Its lifetime ends at most ten minutes
after launch creation, even when the frame opens later. A new launch issues
new resource URLs. The listener checks binding liveness and expiry on each
read. Keep ticket URLs out of messages and evidence. Responses are private and
uncached. The relay sets `Referrer-Policy: no-referrer` and `Vary: Origin`
and disables camera, microphone, geolocation and payment permissions on the
response. Verify that both hosts suppress request paths and secret headers in
logs and traffic exports before using real tickets.

Use the existing [Cloudflare Worker Metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/)
view for aggregate request volume, subrequests, and invocation errors.
A handled HTTP 404, 502, or 503 can still count as a successful invocation.
For an HTTP-level check, use a synthetic frame and record only the status
and time. A known valid synthetic preview should load. An expired or invalid
ticket should return 404, as should an unauthenticated direct origin request.
If a fresh synthetic preview returns 404, verify both secret bindings by name and
check ticket liveness. An unexpected 502 calls for checking origin reachability
and the response policy using the local regression below. These checks provide
health signals without retaining request paths or headers. Per-request forensic
history and counts by rejection cause are unavailable with invocation logs,
traces, and Logpush disabled.

From the workspace root, run the local relay regression with
`node --test apps/builder-execution-proxy/worker.*.test.mjs` and the shared
browser-context matrix with
`pnpm --filter @baci/shared exec vitest run src/experience/private-preview-fetch-context.test.ts`.
Wrangler bundles the shared policy from the workspace into the Worker output.
Before opening
pilot access, verify a synthetic preview renders through the builder frame,
and verify expired tickets and direct origin requests are denied.
