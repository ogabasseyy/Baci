import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { BrowserContext } from 'playwright-core';

export async function startCheckpointHost({
  executionOrigin,
  hostPort,
  launch,
  isActive,
  gateway,
}: {
  executionOrigin: string;
  hostPort: number;
  launch: unknown;
  isActive: () => boolean;
  gateway: { close: () => Promise<void> };
}) {
  const host = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'self'; connect-src 'self'; frame-src ${executionOrigin}; style-src 'unsafe-inline'`
    );
    if (req.url === '/host.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(readFileSync('/opt/experience/checkpoint-b-host.js'));
    } else if (req.url === '/launch') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(launch));
    } else if (req.url === '/active') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ active: isActive() }));
    } else if (req.url?.startsWith('/qa1/')) {
      res.setHeader('Content-Type', 'text/html');
      res.end('<h1>Synthetic canonical destination</h1>');
    } else {
      res.setHeader('Content-Type', 'text/html');
      res.end(
        '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="root"></div><script type="module" src="/host.js"></script></body></html>'
      );
    }
  });
  try {
    await new Promise<void>((resolve, reject) => {
      host.once('error', reject);
      host.listen(hostPort, '127.0.0.1', resolve);
    });
  } catch (error) {
    try {
      await gateway.close();
    } catch {
      console.error(
        'Qualification gateway cleanup failed after host bind failure'
      );
    }
    throw error;
  }
  return host;
}

export async function routeOfflineHttps(
  context: BrowserContext,
  origin: string,
  executionOrigin: string,
  hostPort: number
) {
  // Exercise actual HTTPS document origins entirely inside the offline sandbox.
  // This verifies origin/CSP behavior, not deployed TLS or network performance.
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const port =
      url.origin === origin
        ? hostPort
        : url.origin === executionOrigin
          ? 4101
          : null;
    if (!port || request.method() !== 'GET') return await route.abort();
    const response = await fetch(
      `http://127.0.0.1:${port}${url.pathname}${url.search}`,
      { redirect: 'error' }
    );
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
}
