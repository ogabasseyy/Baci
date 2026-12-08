// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  extractNextBootstrapInlineScriptHashes,
  isRecognizedNextBootstrapScript,
} from '../../../../storefront-edge-platform/src/dispatch/html-script-nonce';

interface RenderedFizzFixtures {
  resolvedHtml: string;
  rejectedHtml: string;
}

const PINNED_FIZZ_RUNTIMES = [
  {
    label: 'react-dom/server.edge production runtime',
    reactModule: 'react',
    reactDomServerModule: 'react-dom/server.edge',
  },
  {
    label: 'next/dist/compiled/react-dom/server.edge production runtime',
    reactModule: 'next/dist/compiled/react',
    reactDomServerModule:
      'next/dist/compiled/react-dom/cjs/react-dom-server.edge.production.js',
  },
] as const;

function renderLiveProductionFizzFixtures(
  reactModule: string,
  reactDomServerModule: string
): RenderedFizzFixtures {
  const runnerScript = `
    const React = require(${JSON.stringify(reactModule)});
    const { renderToReadableStream } = require(${JSON.stringify(reactDomServerModule)});
    function DelayedChunk({ pending, includeStylesheet }) {
      const text = React.use(pending);
      return React.createElement(
        'div',
        null,
        includeStylesheet
          ? React.createElement('link', {
              rel: 'stylesheet',
              href: '/_next/static/css/chunk.css',
              precedence: 'default',
            })
          : null,
        React.createElement('p', null, text)
      );
    }
    (async () => {
      const resolvePromise = new Promise((r) =>
        setTimeout(() => r('Streamed Orbit Storefront'), 10)
      );
      const resolvedStream = await renderToReadableStream(
        React.createElement(
          'html',
          null,
          React.createElement(
            'head',
            null,
            React.createElement('link', {
              rel: 'stylesheet',
              href: '/_next/static/css/shell.css',
              precedence: 'default',
            })
          ),
          React.createElement(
            'body',
            null,
            React.createElement(
              React.Suspense,
              { fallback: React.createElement('span', null, 'Loading shell...') },
              React.createElement(DelayedChunk, {
                pending: resolvePromise,
                includeStylesheet: true,
              })
            )
          )
        )
      );
      const resolvedHtml = await new Response(resolvedStream).text();

      const rejectPromise = new Promise((_r, rej) =>
        setTimeout(() => rej(new Error('upstream_boundary_error')), 10)
      );
      rejectPromise.catch(() => undefined);
      const rejectedStream = await renderToReadableStream(
        React.createElement(
          'html',
          null,
          React.createElement(
            'body',
            null,
            React.createElement(
              React.Suspense,
              { fallback: React.createElement('span', null, 'Fallback...') },
              React.createElement(DelayedChunk, { pending: rejectPromise })
            )
          )
        ),
        { onError: () => 'ERR_DIGEST_42' }
      );
      const rejectedHtml = await new Response(rejectedStream).text();
      process.stdout.write(JSON.stringify({ resolvedHtml, rejectedHtml }));
    })().catch((err) => {
      console.error(err);
      process.exit(1);
    });
  `;
  const stdout = execFileSync(process.execPath, ['-e', runnerScript], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH ?? '', NODE_ENV: 'production' },
    encoding: 'utf8',
    stdio: 'pipe',
  });
  return JSON.parse(stdout) as RenderedFizzFixtures;
}

function extractInlineScriptBodies(html: string): string[] {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((m) => !/\bsrc\s*=/i.test(m[1] ?? ''))
    .map((m) => m[2] ?? '');
}

describe('React 19 / Next.js 16 Fizz inline bootstrap script drift gate', () => {
  it.each(
    PINNED_FIZZ_RUNTIMES
  )('recognizes 100% of live streaming Fizz inline scripts emitted by $label', async ({
    reactModule,
    reactDomServerModule,
  }) => {
    const { resolvedHtml, rejectedHtml } = renderLiveProductionFizzFixtures(
      reactModule,
      reactDomServerModule
    );

    const resolvedScripts = extractInlineScriptBodies(resolvedHtml);
    expect(resolvedScripts.length).toBeGreaterThanOrEqual(2);
    for (const body of resolvedScripts) {
      expect(isRecognizedNextBootstrapScript(body)).toBe(true);
    }
    expect(
      resolvedScripts.some(
        (s) => s.includes('$RC=') || s.includes('$RR=') || s.includes('$RS=')
      )
    ).toBe(true);
    const { sha256Tokens: resolvedHashes } =
      await extractNextBootstrapInlineScriptHashes(
        new Response(resolvedHtml, {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
        { ignoreUpstreamCsp: true }
      );
    expect(resolvedHashes.length).toBe(new Set(resolvedScripts).size);

    const rejectedScripts = extractInlineScriptBodies(rejectedHtml);
    expect(rejectedScripts.length).toBeGreaterThanOrEqual(2);
    expect(rejectedScripts.some((s) => s.includes('$RX='))).toBe(true);
    for (const body of rejectedScripts) {
      expect(isRecognizedNextBootstrapScript(body)).toBe(true);
    }
    const { sha256Tokens: rejectedHashes } =
      await extractNextBootstrapInlineScriptHashes(
        new Response(rejectedHtml, {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
        { ignoreUpstreamCsp: true }
      );
    expect(rejectedHashes.length).toBe(new Set(rejectedScripts).size);
  });
});
