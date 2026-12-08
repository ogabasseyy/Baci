const MAX_GRANT_CAS_ATTEMPTS = 5;
const MAX_ACTIVE_PREVIEW_DIGESTS = 32;
const DIGEST_RE = /^[a-f0-9]{64}$/i;

export interface ParsedPreviewGrantState {
  digests: string[];
  expiresAtByDigest: Record<string, string>;
}

export function parsePreviewGrantState(
  bytes: Uint8Array | null
): ParsedPreviewGrantState {
  if (!bytes) return { digests: [], expiresAtByDigest: {} };
  let rawParsed: unknown;
  try {
    rawParsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('WFP_PREVIEW_GRANT_CORRUPT');
  }
  if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
    throw new Error('WFP_PREVIEW_GRANT_CORRUPT');
  }
  const parsed = rawParsed as {
    activeDigests?: unknown;
    expiresAtByDigest?: unknown;
  };
  if (
    parsed.activeDigests !== undefined &&
    !Array.isArray(parsed.activeDigests)
  ) {
    throw new Error('WFP_PREVIEW_GRANT_CORRUPT');
  }
  const digests = Array.isArray(parsed.activeDigests)
    ? parsed.activeDigests
        .filter((d): d is string => typeof d === 'string' && DIGEST_RE.test(d))
        .map((d) => d.toLowerCase())
    : [];
  const rawExp = parsed.expiresAtByDigest;
  if (
    rawExp !== undefined &&
    (!rawExp || typeof rawExp !== 'object' || Array.isArray(rawExp))
  ) {
    throw new Error('WFP_PREVIEW_GRANT_CORRUPT');
  }
  const expEntries = rawExp
    ? Object.entries(rawExp as Record<string, unknown>)
    : [];
  const expiresAtByDigest = Object.fromEntries(
    expEntries.flatMap(([k, v]) =>
      DIGEST_RE.test(k) &&
      typeof v === 'string' &&
      Number.isFinite(Date.parse(v))
        ? [[k.toLowerCase(), v]]
        : []
    )
  );
  return { digests, expiresAtByDigest };
}

export function serializePreviewGrantPayload(
  merchantId: string,
  merchantSlug: string,
  activeDigests: readonly string[],
  sourceExpiry: Readonly<Record<string, string>>
): Uint8Array {
  const expiresAtByDigest = Object.fromEntries(
    activeDigests.flatMap((d) =>
      sourceExpiry[d] ? [[d, sourceExpiry[d]]] : []
    )
  );
  return new TextEncoder().encode(
    JSON.stringify({
      merchantId,
      merchantSlug,
      activeDigests,
      ...(Object.keys(expiresAtByDigest).length > 0
        ? { expiresAtByDigest }
        : {}),
    })
  );
}

function isDigestExpired(
  digest: string,
  expiresAtByDigest: Readonly<Record<string, string>>,
  nowMs: number
): boolean {
  const raw = expiresAtByDigest[digest];
  if (!raw) return false;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && nowMs > parsed;
}

export async function writeMerchantPreviewGrantIndex(options: {
  merchantId: string;
  merchantSlug: string;
  buildDigest: string;
  previewExpiresAt?: string;
  nowMs?: number;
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
  const nowMs = options.nowMs ?? Date.now();
  let firstPriorBytes: Uint8Array | null | undefined;

  for (let attempt = 0; attempt < MAX_GRANT_CAS_ATTEMPTS; attempt++) {
    const etagBefore = (await options.getR2ObjectEtag(grantKey)) ?? null;
    const priorGrantBytes = await options.getR2Object(grantKey);
    if (firstPriorBytes === undefined) firstPriorBytes = priorGrantBytes;
    const expectedEtag =
      priorGrantBytes === null
        ? null
        : ((await options.getR2ObjectEtag(grantKey)) ?? null);
    if (priorGrantBytes !== null && !expectedEtag) {
      throw new Error('WFP_R2_MISSING_ETAG');
    }
    if (etagBefore !== expectedEtag) {
      continue;
    }
    const prior = parsePreviewGrantState(priorGrantBytes);
    const nextExpiryMap: Record<string, string> = {
      ...prior.expiresAtByDigest,
      ...(options.previewExpiresAt &&
      Number.isFinite(Date.parse(options.previewExpiresAt))
        ? { [targetDigest]: options.previewExpiresAt }
        : {}),
    };
    const expiredPrior = prior.digests.filter(
      (d) => d !== targetDigest && isDigestExpired(d, nextExpiryMap, nowMs)
    );
    const unexpiredMerged = Array.from(
      new Set([
        targetDigest,
        ...prior.digests.filter((d) => !expiredPrior.includes(d)),
      ])
    );
    const activeDigests = unexpiredMerged.slice(0, MAX_ACTIVE_PREVIEW_DIGESTS);
    const evictedDigests = Array.from(
      new Set([
        ...expiredPrior,
        ...unexpiredMerged.slice(MAX_ACTIVE_PREVIEW_DIGESTS),
      ])
    );
    const ok = await options.putR2ObjectIfMatch(
      grantKey,
      serializePreviewGrantPayload(
        options.merchantId,
        options.merchantSlug,
        activeDigests,
        nextExpiryMap
      ),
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
  for (let attempt = 0; attempt < MAX_GRANT_CAS_ATTEMPTS; attempt++) {
    const etagBefore = (await options.getR2ObjectEtag(grantKey)) ?? null;
    const curBytes = await options.getR2Object(grantKey);
    if (curBytes === null) return;
    const cur = parsePreviewGrantState(curBytes);
    if (!cur.digests.includes(targetDigest)) return;
    const expectedEtag = (await options.getR2ObjectEtag(grantKey)) ?? null;
    if (!expectedEtag) throw new Error('WFP_R2_MISSING_ETAG');
    if (etagBefore !== expectedEtag) continue;
    const nextDigests = cur.digests.filter((d) => d !== targetDigest);
    const ok = await options.putR2ObjectIfMatch(
      grantKey,
      serializePreviewGrantPayload(
        options.merchantId,
        options.merchantSlug,
        nextDigests,
        cur.expiresAtByDigest
      ),
      'application/json; charset=utf-8',
      expectedEtag
    );
    if (ok) return;
  }
  throw new Error('WFP_PREVIEW_GRANT_ROLLBACK_CONFLICT');
}
