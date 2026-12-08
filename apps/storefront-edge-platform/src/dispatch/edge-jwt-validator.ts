import { CLOCK_SKEW_TOLERANCE_SECONDS } from './edge-override-constants';

const CART_PROOF_BEARER_RE =
  /^Bearer\s+(cp1\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,})$/i;
const BEARER_TOKEN_RE = /^Bearer\s+([A-Za-z0-9_.-]+)$/i;

export function decodeBase64UrlToBytes(
  input: string
): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  try {
    const binary = atob(padded);
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function isNonExpiredSyntacticJwt(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [rawHeader, rawPayload, rawSig] = parts;
  if (
    !rawHeader ||
    !rawPayload ||
    !rawSig ||
    rawSig.length < 8 ||
    !/^[A-Za-z0-9_-]+$/.test(rawSig)
  ) {
    return false;
  }
  const headerBytes = decodeBase64UrlToBytes(rawHeader);
  const payloadBytes = decodeBase64UrlToBytes(rawPayload);
  if (!headerBytes || !payloadBytes) return false;
  try {
    const dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
    const header = JSON.parse(dec.decode(headerBytes)) as { alg?: unknown };
    const payload = JSON.parse(dec.decode(payloadBytes)) as {
      sub?: unknown;
      exp?: unknown;
    };
    if (
      !header ||
      typeof header !== 'object' ||
      typeof header.alg !== 'string' ||
      !header.alg.trim() ||
      header.alg.toLowerCase() === 'none'
    ) {
      return false;
    }
    if (
      !payload ||
      typeof payload !== 'object' ||
      typeof payload.sub !== 'string' ||
      !payload.sub.trim()
    ) {
      return false;
    }
    if (payload.exp !== undefined) {
      if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
        return false;
      }
      const nowSec = Math.floor(Date.now() / 1000);
      if (payload.exp + CLOCK_SKEW_TOLERANCE_SECONDS <= nowSec) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Syntactic-only JWS shape & expiry pre-filter at the edge (no signature check).
 * Downstream origin API routes MUST perform real cryptographic Supabase JWT signature
 * verification before trusting any forwarded `Authorization` or `x-supabase-auth-token`.
 */
export function extractSyntacticBearerHeader(raw: string | null): {
  header: string | null;
  isCartProof: boolean;
} {
  if (!raw || raw.length > 8_192 || /[\r\n\0]/.test(raw)) {
    return { header: null, isCartProof: false };
  }
  const trimmed = raw.trim();
  const cartMatch = CART_PROOF_BEARER_RE.exec(trimmed);
  if (cartMatch?.[1]) {
    return { header: `Bearer ${cartMatch[1]}`, isCartProof: true };
  }
  const jwtMatch = BEARER_TOKEN_RE.exec(trimmed);
  if (jwtMatch?.[1] && isNonExpiredSyntacticJwt(jwtMatch[1])) {
    return { header: `Bearer ${jwtMatch[1]}`, isCartProof: false };
  }
  return { header: null, isCartProof: false };
}

export function extractSyntacticCompactJwt(raw: string | null): string | null {
  if (!raw || raw.length > 8_192 || /[\r\n\0]/.test(raw)) return null;
  const trimmed = raw.trim();
  return isNonExpiredSyntacticJwt(trimmed) ? trimmed : null;
}
