import 'server-only';

/**
 * Probes an active or `verifying_routing` custom hostname over HTTPS and
 * confirms it serves the expected merchant storefront via either the
 * `x-baci-merchant-slug` response header or the HTML metadata marker.
 */
export async function probeStorefrontRouting(
  hostname: string,
  expectedMerchantSlug: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const response = await fetchImpl(`https://${hostname}/`, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    if (response.status < 200 || response.status >= 300) {
      return {
        ok: false,
        status: response.status,
        error: `Routing probe returned HTTP ${response.status}`,
      };
    }

    const normalizedSlug = expectedMerchantSlug.trim().toLowerCase();
    const headerSlug = response.headers
      .get('x-baci-merchant-slug')
      ?.trim()
      .toLowerCase();
    if (headerSlug) {
      if (headerSlug === normalizedSlug) {
        return { ok: true, status: response.status };
      }
      return {
        ok: false,
        status: response.status,
        error: 'Routing probe reached a different storefront tenant',
      };
    }

    const bodyText = await response.text().catch(() => '');
    const metaMatch = bodyText.match(
      /<meta[^>]+name=["']baci-merchant-slug["'][^>]+content=["']([^"']+)["']/i
    );
    const dataAttrMatch = bodyText.match(
      /data-baci-merchant-slug=["']([^"']+)["']/i
    );
    const markerSlug = (metaMatch?.[1] ?? dataAttrMatch?.[1] ?? '')
      .trim()
      .toLowerCase();

    if (markerSlug && markerSlug === normalizedSlug) {
      return { ok: true, status: response.status };
    }

    return {
      ok: false,
      status: response.status,
      error:
        'Routing probe did not confirm expected storefront tenant response',
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Routing probe failed',
    };
  }
}
