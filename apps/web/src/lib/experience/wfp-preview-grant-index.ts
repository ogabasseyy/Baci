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

/**
 * Updates `routing/previews/merchants/<merchantId>.json` atomically across processes
 * when S3/R2 ETag conditional writes (`If-Match` / `If-None-Match: "*"`) are available,
 * retaining up to `MAX_ACTIVE_PREVIEW_DIGESTS` (32) most-recent preview digests.
 */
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
  writeJsonObject: (key: string, value: unknown) => Promise<void>;
}): Promise<{ grantKey: string; priorGrantBytes: Uint8Array | null }> {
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
        : ((await options.getR2ObjectEtag?.(grantKey)) ?? null);
    const activeDigests = Array.from(
      new Set([targetDigest, ...parseGrantDigests(priorGrantBytes)])
    ).slice(0, MAX_ACTIVE_PREVIEW_DIGESTS);
    const payload = {
      merchantId: options.merchantId,
      merchantSlug: options.merchantSlug,
      activeDigests,
    };
    if (!options.putR2ObjectIfMatch) {
      await options.writeJsonObject(grantKey, payload);
      return { grantKey, priorGrantBytes: firstPriorBytes ?? null };
    }
    const ok = await options.putR2ObjectIfMatch(
      grantKey,
      enc.encode(JSON.stringify(payload)),
      'application/json; charset=utf-8',
      expectedEtag
    );
    if (ok) {
      return { grantKey, priorGrantBytes: firstPriorBytes ?? null };
    }
  }
  throw new Error('WFP_PREVIEW_GRANT_CONFLICT');
}
