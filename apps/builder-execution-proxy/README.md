# Private builder preview relay

The browser loads ticket-bound preview output at
`https://baci-builder-output.ogabassey-ai.workers.dev`. The Worker relays GET
requests for `/resource/<ticket>/index.html`, its script and stylesheet, and
allowlisted asset paths to the fixed TLS origin
`https://builder-output-origin.usebaci.com`. The delivery listener validates the
ticket and session. Preview launch runs on the authenticated builder host.

The Contabo origin needs a dedicated DNS record and a valid TLS certificate.
Configure the origin-only Caddy virtual host to accept the dedicated
`X-Baci-Execution-Origin-Key` before forwarding to the private delivery
listener with Host `baci-builder-output.ogabassey-ai.workers.dev`. Supply the
same generated 32-byte base64url value through the Worker
`EXECUTION_ORIGIN_KEY` secret binding and the protected Caddy service
environment. The worker forwards only that key and the opaque browser Origin,
and the origin ingress removes the key before forwarding to delivery.

The Worker requires an HTML document CSP with `sandbox allow-scripts`. The
listener controls `frame-ancestors`. CORS is restricted to the opaque sandbox
for subresources and the response is always private and uncached. Verify that
both hosts suppress request paths and secret headers in logs and traffic
exports before using real tickets.

Run the local relay regression with
`node --test apps/builder-execution-proxy/worker.test.mjs`. Before opening
pilot access, verify a synthetic preview renders through the builder frame,
and verify expired tickets and direct origin requests are denied.
