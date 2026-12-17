// A URL elsewhere in an anchor or Flight payload says nothing about which
// SKU the ProductGroup actually advertises. Match the offer in the same row.
function matchesGroup(group, canonical, id) {
  if (group.url !== canonical || !Array.isArray(group.hasVariant)) return false;
  const variantUrl = `${canonical}?variantId=${id}`;
  const matches = group.hasVariant.filter((row) => row?.url === variantUrl);
  if (matches.length !== 1 || matches[0]['@type'] !== 'Product') return false;
  const offer = matches[0].offers;
  return (
    offer?.['@type'] === 'Offer' &&
    offer.url === variantUrl &&
    Number.isFinite(offer.price) &&
    offer.price >= 0
  );
}

// A streamed error or an unknown SKU can still return HTTP 200. Require the
// resolver's positive marker, original canonical and a completed HTML document.
export async function isValidVariantDocument(bytes, id, canonical) {
  let marked = false;
  let canonicals = 0;
  let groups = 0;
  let matchingOffer = false;
  let script = '';
  let canonicalMatch = false;
  let redirected = false;
  const parser = new globalThis.HTMLRewriter()
    .on('meta[name="robots"]', {
      element(el) {
        if (
          el.getAttribute('data-baci-variant') === id &&
          el.getAttribute('content') === 'noindex, follow'
        )
          marked = true;
      },
    })
    .on('link[rel="canonical"]', {
      element(el) {
        canonicals++;
        canonicalMatch = el.getAttribute('href') === canonical;
      },
    })
    .on('script[type="application/ld+json"]', {
      element(el) {
        script = '';
        el.onEndTag(() => {
          const group = JSON.parse(script);
          if (group?.['@type'] === 'ProductGroup') {
            groups++;
            matchingOffer = matchesGroup(group, canonical, id);
          }
        });
      },
      text(chunk) {
        script += chunk.text;
      },
    })
    .on('meta[http-equiv]', {
      element(el) {
        if (el.getAttribute('http-equiv')?.toLowerCase() === 'refresh')
          redirected = true;
      },
    });
  await parser
    .transform(
      new Response(bytes, {
        headers: { 'content-type': 'text/html;charset=utf-8' },
      })
    )
    .arrayBuffer();
  const text = new TextDecoder().decode(bytes);
  return (
    marked &&
    canonicals === 1 &&
    canonicalMatch &&
    !redirected &&
    groups === 1 &&
    matchingOffer &&
    /<\/html>\s*$/i.test(text) &&
    !/NEXT_REDIRECT;|NEXT_HTTP_ERROR_FALLBACK;|<!--\$!-->|\$RX\("/.test(text)
  );
}
