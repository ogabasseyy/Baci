const MAX_GRANT_CAS_ATTEMPTS = 5;
const MAX_ACTIVE_PREVIEW_DIGESTS = 32;

function parseGrantDigests(bytes: Uint8Array | null): string[] {
  if (!bytes) return [];
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
      activeDigests?: unknown;
    };
    return Array.isArray(parsed.activeDigests)
      ? parsed.activeDigests
          .filter(
            (d): d is string =>
              typeof d === 'string' && /^[a-f0-9]{64}$/i.test(d)
          )
          .map((d) => d.toLowerCase())
      : [];
  } catch {
    return [];
  }
}

export async function writeMerchantPreviewGrantIndex(options: {
  merchantId: string;
  merchantSlug: string;
  buildDigest: string;
  getR2Object: (key: string) => Promise<Uint8Array | null>;
  getR2ObjectEtag?: (key: string) => Promise<string | null> | string | null;
  putR2ObjectIfMatch?: (
    key: string,
    bytes: Uint8Array,
    contentType: string,
    expectedEtag: string | null
  ) => Promise<boolean>;
  writeJsonObject?: (key: string, value: unknown) => Promise<void>;
}): Promise<{
  grantKey: string;
  priorGrantBytes: Uint8Array | null;
  evictedDigests: string[];
}> {
  if (
    typeof options.putR2ObjectIfMatch !== 'function' ||
    typeof options.getR2ObjectEtag !== 'function'
  ) {
    throw new Error('WFP_PREVIEW_GRANT_CAS_REQUIRED');
  }
  const grantKey = `routing/previews/merchants/${options.merchantId.toLowerCase()}.json`;
  const targetDigest = options.buildDigest.toLowerCase();
  const enc = new TextEncoder();
  let firstPriorBytes: Uint8Array | null | undefined;

  for (let attempt = 0; attempt < MAX_GRANT_CAS_ATTEMPTS; attempt++) {
    const priorGrantBytes = await options.getR2Object(grantKey);
    if (firstPriorBytes === undefined) firstPriorBytes = priorGrantBytes;
    const expectedEtag =
      priorGrantBytes === null
        ? null
        : ((await options.getR2ObjectEtag(grantKey)) ?? null);
    if (priorGrantBytes !== null && !expectedEtag) {
      throw new Error('WFP_R2_MISSING_ETAG');
    }
    const mergedDigests = Array.from(
      new Set([targetDigest, ...parseGrantDigests(priorGrantBytes)])
    );
    const activeDigests = mergedDigests.slice(0, MAX_ACTIVE_PREVIEW_DIGESTS);
    const evictedDigests = mergedDigests.slice(MAX_ACTIVE_PREVIEW_DIGESTS);
    const payload = {
      merchantId: options.merchantId,
      merchantSlug: options.merchantSlug,
      activeDigests,
    };
    const ok = await options.putR2ObjectIfMatch(
      grantKey,
      enc.encode(JSON.stringify(payload)),
      'application/json; charset=utf-8',
      expectedEtag
    );
    if (ok) {
      return {
        grantKey,
        priorGrantBytes: firstPriorBytes ?? null,
        evictedDigests,
      };
    }
  }
  throw new Error('WFP_PREVIEW_GRANT_CONFLICT');
}

export async function removeMerchantPreviewGrantDigest(options: {
  merchantId: string;
  merchantSlug: string;
  buildDigest: string;
  getR2Object: (key: string) => Promise<Uint8Array | null>;
  getR2ObjectEtag: (key: string) => Promise<string | null> | string | null;
  putR2ObjectIfMatch: (
    key: string,
    bytes: Uint8Array,
    contentType: string,
    expectedEtag: string | null
  ) => Promise<boolean>;
}): Promise<void> {
  const grantKey = `routing/previews/merchants/${options.merchantId.toLowerCase()}.json`;
  const targetDigest = options.buildDigest.toLowerCase();
  const enc = new TextEncoder();
  for (let attempt = 0; attempt < MAX_GRANT_CAS_ATTEMPTS; attempt++) {
    const curBytes = await options.getR2Object(grantKey);
    if (curBytes === null) return;
    const curDigests = parseGrantDigests(curBytes);
    if (!curDigests.includes(targetDigest)) return;
    const expectedEtag = await options.getR2ObjectEtag(grantKey);
    if (!expectedEtag) throw new Error('WFP_R2_MISSING_ETAG');
    const nextDigests = curDigests.filter((d) => d !== targetDigest);
    const ok = await options.putR2ObjectIfMatch(
      grantKey,
      enc.encode(
        JSON.stringify({
          merchantId: options.merchantId,
          merchantSlug: options.merchantSlug,
          activeDigests: nextDigests,
        })
      ),
      'application/json; charset=utf-8',
      expectedEtag
    );
    if (ok) return;
  }
  throw new Error('WFP_PREVIEW_GRANT_ROLLBACK_CONFLICT');
}
