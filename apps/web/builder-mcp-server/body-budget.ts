export const DEFAULT_MCP_REQUEST_BYTES = 65536;
// Worst-case 6x JSON \u00XX expansion of 4 MiB UTF-8 source + 2 MiB JSON-RPC envelope.
export const EXPERIENCE_SOURCE_REQUEST_BYTES = 26 * 1024 * 1024;
export const EXPERIENCE_CHUNK_REQUEST_BYTES = 131072;
export const MAX_CONCURRENT_LARGE_BODIES = 2;
export const MAX_CONCURRENT_CHUNK_BODIES = 4;
export const MAX_PER_TOKEN_CHUNK_BODIES = 2;
export const LARGE_BODY_READ_TIMEOUT_MS = 15000;

export function createLargeBodyConcurrencyGate() {
  let activeSourceBodies = 0;
  let activeChunkBodies = 0;
  const activeSourceTokens = new Set<string>();
  const activeChunkTokens = new Map<string, number>();

  return {
    tryClaim(
      token: string | undefined,
      streamBudget: number
    ): (() => void) | null {
      const isChunk = streamBudget <= EXPERIENCE_CHUNK_REQUEST_BYTES;
      if (isChunk) {
        const perToken =
          token !== undefined ? (activeChunkTokens.get(token) ?? 0) : 0;
        if (
          activeChunkBodies >= MAX_CONCURRENT_CHUNK_BODIES ||
          (token !== undefined && perToken >= MAX_PER_TOKEN_CHUNK_BODIES)
        ) {
          return null;
        }
        activeChunkBodies += 1;
        if (token !== undefined) activeChunkTokens.set(token, perToken + 1);
        let released = false;
        return () => {
          if (released) return;
          released = true;
          activeChunkBodies -= 1;
          if (token !== undefined) {
            const next = (activeChunkTokens.get(token) ?? 1) - 1;
            if (next <= 0) activeChunkTokens.delete(token);
            else activeChunkTokens.set(token, next);
          }
        };
      }
      if (
        activeSourceBodies >= MAX_CONCURRENT_LARGE_BODIES ||
        (token !== undefined && activeSourceTokens.has(token))
      ) {
        return null;
      }
      activeSourceBodies += 1;
      if (token !== undefined) activeSourceTokens.add(token);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        activeSourceBodies -= 1;
        if (token !== undefined) activeSourceTokens.delete(token);
      };
    },
  };
}

function capForToolName(toolName: unknown): number {
  if (
    toolName === 'begin_experience_upload' ||
    toolName === 'read_experience'
  ) {
    return EXPERIENCE_SOURCE_REQUEST_BYTES;
  }
  return toolName === 'write_experience_chunk'
    ? EXPERIENCE_CHUNK_REQUEST_BYTES
    : DEFAULT_MCP_REQUEST_BYTES;
}

export function resolveAllowedMcpBodyBytes(
  parsed: unknown,
  experienceEnabled: boolean,
  authenticated: boolean
): number {
  if (
    !experienceEnabled ||
    !authenticated ||
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed)
  ) {
    return DEFAULT_MCP_REQUEST_BYTES;
  }
  const rpc = parsed as { method?: unknown; params?: unknown };
  if (
    rpc.method !== 'tools/call' ||
    !rpc.params ||
    typeof rpc.params !== 'object'
  ) {
    return DEFAULT_MCP_REQUEST_BYTES;
  }
  return capForToolName((rpc.params as { name?: unknown }).name);
}

function readJsonStringToken(
  src: string,
  openQuoteIdx: number
): { value: string; nextIdx: number } | null {
  let i = openQuoteIdx + 1;
  const start = i;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"') {
      try {
        return {
          value: JSON.parse(src.slice(openQuoteIdx, i + 1)) as string,
          nextIdx: i + 1,
        };
      } catch {
        return { value: src.slice(start, i), nextIdx: i + 1 };
      }
    }
    i++;
  }
  return null;
}

function skipJsonWs(src: string, idx: number): number {
  let i = idx;
  while (i < src.length && /\s/.test(src[i] ?? '')) i++;
  return i;
}

/**
 * Inspects a bounded UTF-8 prefix at JSON brace depth 1..2 so non-experience
 * RPC calls are rejected at 64 KiB during streaming without buffering 26 MiB,
 * while preserving valid reversed-key JSON-RPC uploads where `arguments` precedes `name`.
 */
export function resolveStreamingPrefixCap(prefixUtf8: string): number {
  let i = skipJsonWs(prefixUtf8, 0);
  if (i >= prefixUtf8.length) return DEFAULT_MCP_REQUEST_BYTES;
  if (prefixUtf8[i] !== '{') return DEFAULT_MCP_REQUEST_BYTES;
  let depth = 0;
  let inParamsAtDepth2 = false;
  let sawParamsArguments = false;
  let pendingKey: string | null = null;
  let expectKey = false;
  // Intentional reversed-key JSON-RPC support: only prefixes already inside params.arguments
  // (bounded by createLargeBodyConcurrencyGate + post-parse resolveAllowedMcpBodyBytes) stream >64 KiB.
  const fallbackCap = () =>
    sawParamsArguments
      ? EXPERIENCE_SOURCE_REQUEST_BYTES
      : DEFAULT_MCP_REQUEST_BYTES;
  while (i < prefixUtf8.length) {
    const ch = prefixUtf8[i];
    if (ch === '"') {
      const tok = readJsonStringToken(prefixUtf8, i);
      if (!tok) return fallbackCap();
      i = skipJsonWs(prefixUtf8, tok.nextIdx);
      if (expectKey && prefixUtf8[i] === ':') {
        pendingKey = tok.value;
        expectKey = false;
        i = skipJsonWs(prefixUtf8, i + 1);
        if (depth === 1 && pendingKey === 'method' && prefixUtf8[i] === '"') {
          const mVal = readJsonStringToken(prefixUtf8, i);
          if (!mVal) return DEFAULT_MCP_REQUEST_BYTES;
          if (mVal.value !== 'tools/call') return DEFAULT_MCP_REQUEST_BYTES;
          i = mVal.nextIdx;
          pendingKey = null;
        } else if (
          depth === 2 &&
          inParamsAtDepth2 &&
          pendingKey === 'name' &&
          prefixUtf8[i] === '"'
        ) {
          const nVal = readJsonStringToken(prefixUtf8, i);
          if (!nVal) return DEFAULT_MCP_REQUEST_BYTES;
          return capForToolName(nVal.value);
        } else if (
          depth === 2 &&
          inParamsAtDepth2 &&
          pendingKey === 'arguments'
        ) {
          sawParamsArguments = true;
        }
        continue;
      }
      pendingKey = null;
      continue;
    }
    if (ch === '{') {
      const enteringParams = depth === 1 && pendingKey === 'params';
      depth += 1;
      if (enteringParams) inParamsAtDepth2 = true;
      pendingKey = null;
      expectKey = depth === 1 || (depth === 2 && inParamsAtDepth2);
    } else if (ch === '}') {
      if (depth === 2 && inParamsAtDepth2) inParamsAtDepth2 = false;
      depth -= 1;
      pendingKey = null;
      expectKey = false;
    } else if (ch === '[') {
      depth += 1;
      pendingKey = null;
      expectKey = false;
    } else if (ch === ']') {
      depth -= 1;
    } else if (ch === ',') {
      pendingKey = null;
      expectKey = depth === 1 || (depth === 2 && inParamsAtDepth2);
    }
    i += 1;
  }
  return fallbackCap();
}
