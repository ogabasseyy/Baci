import type { BrowserContext } from 'playwright-core';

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
