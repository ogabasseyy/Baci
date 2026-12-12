import type { Metadata } from 'next';
import Link from 'next/link';
import AppBody from '@/components/app-body';
import { PlatformFooter } from '@/components/platform/footer';
import { PlatformHeader } from '@/components/platform/header';
import { JsonLd } from '@/components/seo/json-ld';
import { Button } from '@/components/ui/button';
import {
  AGENTIC_API_VERSION,
  SUPPORTED_AGENTIC_API_VERSIONS,
} from '@/lib/agentic/api-versions';
import {
  PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION,
  SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS,
} from '@/lib/agentic/public-mcp-http';
import {
  DEVELOPERS_JSON_LD,
  DEVELOPERS_PAGE_DESCRIPTION,
  DEVELOPERS_PAGE_TITLE,
  DEVELOPERS_PAGE_URL,
  DISCOVERY_ENDPOINTS,
  MCP_INITIALIZE_CURL_EXAMPLE,
  RATE_LIMIT_HEADERS,
  REST_DISCOVERY_CURL_EXAMPLE,
} from './developers-data';

import { PartnerApi } from './partner-api';

export const metadata: Metadata = {
  title: DEVELOPERS_PAGE_TITLE,
  description: DEVELOPERS_PAGE_DESCRIPTION,
  alternates: { canonical: DEVELOPERS_PAGE_URL },
};

const CODE_BADGE = 'rounded bg-muted px-1.5 py-0.5 text-sm';

export default function DevelopersPage() {
  return (
    <AppBody>
      <JsonLd data={DEVELOPERS_JSON_LD} />
      <div className="flex min-h-screen flex-col bg-background font-sans text-foreground selection:bg-accent/30">
        <PlatformHeader />
        <main id="main-content" className="flex-1 pt-24 pb-20">
          <div className="container mx-auto max-w-4xl space-y-16 px-4 md:px-6">
            <header className="space-y-4">
              <p className="text-sm font-semibold uppercase tracking-wider text-primary">
                Baci Developers
              </p>
              <h1 className="text-4xl font-bold tracking-tight md:text-5xl">
                Baci API, MCP &amp; AI Agent Documentation
              </h1>
              <p className="text-lg text-muted-foreground leading-relaxed">
                Integrate partner checkouts, AI agents, and storefront templates
                with Baci. Every published merchant storefront can expose
                host-scoped discovery manifests, Markdown mirrors, and a
                read-only Streamable HTTP MCP server unless the merchant opts
                out in dashboard settings.
              </p>
              <div className="flex flex-wrap gap-3 pt-2">
                <Button asChild>
                  <a href="#partner-api">Partner API</a>
                </Button>
                <Button asChild variant="outline">
                  <a href="/llms.txt">Read Platform llms.txt</a>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/developers/submit">
                    Submit a Storefront Template
                  </Link>
                </Button>
              </div>
            </header>

            <PartnerApi />

            <section aria-labelledby="discovery-heading" className="space-y-6">
              <h2 id="discovery-heading" className="text-2xl font-bold">
                Discovery &amp; Protocol Endpoints
              </h2>
              <p className="text-muted-foreground">
                Discovery endpoints are resolved strictly from the incoming
                request host so every published storefront serves its own
                isolated catalog, policies, and support contact details.
              </p>
              <ul className="grid gap-4 sm:grid-cols-2">
                {DISCOVERY_ENDPOINTS.map((endpoint) => (
                  <li
                    key={endpoint.path}
                    className="rounded-xl border border-border bg-card p-5"
                  >
                    <h3 className="font-semibold text-foreground">
                      {endpoint.name}
                    </h3>
                    <p className="mt-1 font-mono text-xs text-primary">
                      {endpoint.path}
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {endpoint.description}
                    </p>
                  </li>
                ))}
              </ul>
            </section>

            <section aria-labelledby="mcp-heading" className="space-y-4">
              <h2 id="mcp-heading" className="text-2xl font-bold">
                Model Context Protocol (MCP)
              </h2>
              <p className="text-muted-foreground leading-relaxed">
                Published Baci storefronts with agent discovery enabled expose a
                public, read-only Streamable HTTP MCP endpoint at{' '}
                <code className={CODE_BADGE}>POST /api/mcp</code> (protocol
                versions{' '}
                <code className={CODE_BADGE}>
                  {SUPPORTED_PUBLIC_MCP_PROTOCOL_VERSIONS.join(', ')}
                </code>
                ; default{' '}
                <code className={CODE_BADGE}>
                  {PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION}
                </code>
                ), discoverable from{' '}
                <code className={CODE_BADGE}>/.well-known/mcp.json</code>. Every
                request after <code className={CODE_BADGE}>initialize</code>{' '}
                must include a supported{' '}
                <code className={CODE_BADGE}>MCP-Protocol-Version</code> header
                (omitted or unsupported headers return HTTP 400). Supported
                read-only tools include{' '}
                <code className={CODE_BADGE}>search_products</code>,{' '}
                <code className={CODE_BADGE}>get_product</code>,{' '}
                <code className={CODE_BADGE}>browse_categories</code>, and{' '}
                <code className={CODE_BADGE}>get_store_info</code>.
              </p>
              <pre className="overflow-x-auto rounded-xl border border-border bg-muted p-4 text-xs leading-relaxed">
                <code>{MCP_INITIALIZE_CURL_EXAMPLE}</code>
              </pre>
            </section>

            <section aria-labelledby="rest-auth-heading" className="space-y-4">
              <h2 id="rest-auth-heading" className="text-2xl font-bold">
                Authentication &amp; Example Requests
              </h2>
              <p className="text-muted-foreground leading-relaxed">
                Public discovery documents, Markdown mirrors, and read-only MCP
                tools require no API key. Approved partner checkout routes under{' '}
                <code className={CODE_BADGE}>/api/agentic/*</code> require a
                Bearer token, HMAC request signature headers, and a supported{' '}
                <code className={CODE_BADGE}>Api-Version</code> header.
              </p>
              <pre className="overflow-x-auto rounded-xl border border-border bg-muted p-4 text-xs leading-relaxed">
                <code>{REST_DISCOVERY_CURL_EXAMPLE}</code>
              </pre>
            </section>

            <section
              aria-labelledby="rate-limits-heading"
              className="space-y-4"
            >
              <h2 id="rate-limits-heading" className="text-2xl font-bold">
                Rate Limits
              </h2>
              <p className="text-muted-foreground">
                Public REST and agentic API endpoints emit standard IETF
                rate-limit headers so clients can self-throttle cleanly:
              </p>
              <dl className="grid gap-3 sm:grid-cols-2">
                {RATE_LIMIT_HEADERS.map((item) => (
                  <div
                    key={item.header}
                    className="rounded-xl border border-border bg-card p-4"
                  >
                    <dt className="font-mono text-sm font-semibold text-foreground">
                      {item.header}
                    </dt>
                    <dd className="mt-1 text-sm text-muted-foreground">
                      {item.meaning}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>

            <section
              id="versioning-and-deprecation"
              aria-labelledby="versioning-heading"
              className="space-y-4"
            >
              <h2 id="versioning-heading" className="text-2xl font-bold">
                API Versioning, Deprecation &amp; Sunset Policy
              </h2>
              <p className="text-muted-foreground leading-relaxed">
                Agentic commerce API contracts use date-based versions sent via
                the <code className={CODE_BADGE}>Api-Version</code> request
                header. The current version is{' '}
                <code className={CODE_BADGE}>{AGENTIC_API_VERSION}</code> and
                currently supported versions are{' '}
                <code className={CODE_BADGE}>
                  {SUPPORTED_AGENTIC_API_VERSIONS.join(', ')}
                </code>
                .
              </p>
              <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
                <li>
                  Additive fields and new optional endpoints are rolled out
                  without breaking existing versioned contracts.
                </li>
                <li>
                  Deprecated API versions receive a minimum{' '}
                  <strong className="text-foreground">
                    90-day advance notice window
                  </strong>{' '}
                  before removal.
                </li>
                <li>
                  During a deprecation window, affected responses include RFC
                  8594{' '}
                  <code className="rounded bg-muted px-1 py-0.5">
                    Deprecation
                  </code>{' '}
                  and{' '}
                  <code className="rounded bg-muted px-1 py-0.5">Sunset</code>{' '}
                  HTTP headers alongside a{' '}
                  <code className="rounded bg-muted px-1 py-0.5">
                    Link: &lt;{DEVELOPERS_PAGE_URL}#versioning-and-deprecation
                    &gt;; rel=&quot;sunset&quot;
                  </code>{' '}
                  header.
                </li>
              </ul>
            </section>
          </div>
        </main>
        <PlatformFooter />
      </div>
    </AppBody>
  );
}
