import type { Metadata } from 'next';
import Link from 'next/link';
import AppBody from '@/components/app-body';
import { PlatformFooter } from '@/components/platform/footer';
import { PlatformHeader } from '@/components/platform/header';
import { JsonLd } from '@/components/seo/json-ld';
import { Button } from '@/components/ui/button';
import { PLATFORM_CONFIG } from '@/config/platform';
import {
  AGENTIC_API_VERSION,
  SUPPORTED_AGENTIC_API_VERSIONS,
} from '@/lib/agentic/api-versions';

const canonicalBase = PLATFORM_CONFIG.url.replace(/\/+$/, '');
const developersUrl = `${canonicalBase}/developers`;

export const metadata: Metadata = {
  title: 'Baci Developers — API, MCP & Agent Integration Docs',
  description:
    'Public developer documentation for the Baci commerce API, OpenAPI schema, Model Context Protocol (MCP) storefront endpoints, rate limits, and deprecation policy.',
  alternates: {
    canonical: developersUrl,
  },
};

const DISCOVERY_ENDPOINTS = [
  {
    name: 'OpenAPI 3.1 Specification',
    path: '/openapi.json',
    description:
      'Machine-readable REST schema for catalog search, lookup, checkout sessions, and typed error models.',
  },
  {
    name: 'MCP Discovery Manifest',
    path: '/.well-known/mcp.json',
    description:
      'Model Context Protocol server card exposing public read-only Streamable HTTP storefront tools at /api/mcp.',
  },
  {
    name: 'Agent Skills Index',
    path: '/.well-known/agent-skills/index.json',
    description:
      'Skill index with SHA-256 digests and when-to-use guidance for AI shopping and browsing agents.',
  },
  {
    name: 'LLM Context & Markdown Negotiation',
    path: '/llms.txt',
    description:
      'Domain-scoped guide for AI agents. Public pages also support Accept: text/markdown with Vary: Accept.',
  },
  {
    name: 'Agent Commerce & UCP Profiles',
    path: '/.well-known/ucp',
    description:
      'Universal Commerce Protocol and ACP capability manifests scoped per published storefront host.',
  },
] as const;

const RATE_LIMIT_HEADERS = [
  {
    header: 'RateLimit-Limit',
    meaning: 'Maximum requests permitted within the route quota window.',
  },
  {
    header: 'RateLimit-Policy',
    meaning:
      'Structured IETF quota policy (for example, 50;w=60 for 50 requests per 60 seconds).',
  },
  {
    header: 'RateLimit-Remaining',
    meaning: 'Remaining quota in the active window (included on HTTP 429).',
  },
  {
    header: 'RateLimit-Reset & Retry-After',
    meaning:
      'Seconds until the current quota window resets; honor Retry-After before retrying a 429 response.',
  },
] as const;

export default function DevelopersPage() {
  return (
    <AppBody>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'TechArticle',
          headline: 'Baci Developers — API, MCP & Agent Integration Docs',
          description: metadata.description,
          url: developersUrl,
          publisher: {
            '@type': 'Organization',
            name: PLATFORM_CONFIG.name,
            url: canonicalBase,
          },
          isPartOf: {
            '@type': 'WebSite',
            name: PLATFORM_CONFIG.name,
            url: canonicalBase,
          },
        }}
      />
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
                Integrate AI agents, shopping assistants, and storefront
                templates with Baci. Every published merchant storefront can
                expose host-scoped discovery manifests, Markdown mirrors, and a
                read-only Streamable HTTP MCP server unless the merchant opts
                out in dashboard settings.
              </p>
              <div className="flex flex-wrap gap-3 pt-2">
                <Button asChild>
                  <Link href="/openapi.json">View OpenAPI Schema</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/developers/submit">
                    Submit a Storefront Template
                  </Link>
                </Button>
              </div>
            </header>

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
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
                  POST /api/mcp
                </code>{' '}
                (protocol version{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
                  2025-06-18
                </code>
                ), discoverable from{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
                  /.well-known/mcp.json
                </code>
                . Supported read-only tools include{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
                  search_products
                </code>
                ,{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
                  get_product
                </code>
                ,{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
                  browse_categories
                </code>
                , and{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
                  get_store_info
                </code>
                .
              </p>
              <pre className="overflow-x-auto rounded-xl border border-border bg-muted p-4 text-xs leading-relaxed">
                <code>{`curl -sS -X POST https://<storefront-domain>/api/mcp \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"my-agent","version":"1.0"}}}'`}</code>
              </pre>
            </section>

            <section aria-labelledby="rest-auth-heading" className="space-y-4">
              <h2 id="rest-auth-heading" className="text-2xl font-bold">
                Authentication &amp; Example Requests
              </h2>
              <p className="text-muted-foreground leading-relaxed">
                Public discovery documents, Markdown mirrors, and read-only MCP
                tools require no API key. Approved partner checkout routes under{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
                  /api/agentic/*
                </code>{' '}
                require a Bearer token, HMAC request signature headers, and a
                supported{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
                  Api-Version
                </code>{' '}
                header.
              </p>
              <pre className="overflow-x-auto rounded-xl border border-border bg-muted p-4 text-xs leading-relaxed">
                <code>{`# Fetch Markdown directly via content negotiation
curl -sS -H "Accept: text/markdown" https://<storefront-domain>/

# Inspect public catalog products with standard rate-limit headers
curl -sS -i "https://<storefront-domain>/api/storefront/products?limit=10"`}</code>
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
                the{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
                  Api-Version
                </code>{' '}
                request header. The current version is{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
                  {AGENTIC_API_VERSION}
                </code>{' '}
                and currently supported versions are{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm">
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
                    Link: &lt;{developersUrl}#versioning-and-deprecation&gt;;
                    rel=&quot;sunset&quot;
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
