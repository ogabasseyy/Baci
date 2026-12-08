import { isRecognizedReactFizzInlineScript } from './fizz-inline-scripts';

const MAX_HASHABLE_ORIGIN_HTML_BYTES = 8 * 1024 * 1024;
const EXTERNAL_SRC_ATTR_RE = /\bsrc\s*=/i;
const NONCE_OR_HASH_RE =
  /'(?:nonce-[A-Za-z0-9+/=_-]{2,128}|sha(?:256|384|512)-[A-Za-z0-9+/=_-]{20,128})'/;

const INIT_PUSH_PREFIX = '(self.__next_f=self.__next_f||[]).push(';
const CONT_PUSH_PREFIX = 'self.__next_f.push(';

function hasValidJsonArrayCallArg(expr: string, prefix: string): boolean {
  if (!expr.startsWith(prefix) || !expr.endsWith(')')) return false;
  const inner = expr.slice(prefix.length, -1).trim();
  if (!inner.startsWith('[') || !inner.endsWith(']')) return false;
  try {
    return Array.isArray(JSON.parse(inner));
  } catch {
    return false;
  }
}

/**
 * Strictly validates complete Next.js App Router RSC Flight initialization and
 * continuation scripts (`self.__next_f=[]`, `(self.__next_f=self.__next_f||[]).push([...])`,
 * `self.__next_f.push([...])`) with JSON-array argument parsing so arbitrary
 * expressions or trailing statements after `;` can never obtain a CSP hash.
 */
export function isRecognizedNextBootstrapScript(scriptBody: string): boolean {
  const trimmed = scriptBody.trim().replace(/;$/, '').trim();
  if (trimmed.length === 0 || trimmed.length > 262_144) return false;
  if (
    trimmed === 'self.__next_f=[]' ||
    trimmed === 'self.__next_f=self.__next_f||[]'
  ) {
    return true;
  }
  return (
    hasValidJsonArrayCallArg(trimmed, INIT_PUSH_PREFIX) ||
    hasValidJsonArrayCallArg(trimmed, CONT_PUSH_PREFIX) ||
    isRecognizedReactFizzInlineScript(trimmed)
  );
}

function resolveEffectiveScriptDirective(cspHeader: string): string {
  const directives = cspHeader.split(';').map((d) => d.trim());
  const findDir = (prefix: string) =>
    directives.find((d) => d.toLowerCase().startsWith(prefix));
  return (
    findDir('script-src-elem ') ??
    findDir('script-src ') ??
    findDir('default-src ') ??
    ''
  );
}

async function sha256CspToken(exactScriptText: string): Promise<string> {
  const bytes = new TextEncoder().encode(exactScriptText);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  let bin = '';
  for (const b of new Uint8Array(digest)) bin += String.fromCharCode(b);
  return `'sha256-${btoa(bin)}'`;
}

export async function extractNextBootstrapInlineScriptHashes(
  originResponse: Response,
  options?: { ignoreUpstreamCsp?: boolean }
): Promise<{ response: Response; sha256Tokens: string[] }> {
  const ct = (originResponse.headers.get('content-type') ?? '').toLowerCase();
  const scriptDir = resolveEffectiveScriptDirective(
    originResponse.headers.get('content-security-policy') ?? ''
  );
  if (
    !ct.startsWith('text/html') ||
    (!options?.ignoreUpstreamCsp &&
      (!scriptDir.includes("'unsafe-inline'") ||
        NONCE_OR_HASH_RE.test(scriptDir))) ||
    originResponse.body === null
  ) {
    return { response: originResponse, sha256Tokens: [] };
  }

  const reader = originResponse.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let exceededBudget = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    chunks.push(value);
    total += value.byteLength;
    if (total > MAX_HASHABLE_ORIGIN_HTML_BYTES) {
      exceededBudget = true;
      break;
    }
  }
  const collectPrefixBootstrapHashes = async (
    bufs: readonly Uint8Array[],
    byteLen: number
  ): Promise<{ merged: Uint8Array<ArrayBuffer>; tokens: string[] }> => {
    const merged = new Uint8Array(byteLen);
    let offset = 0;
    for (const c of bufs) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    const html = new TextDecoder().decode(merged);
    const sha256Set = new Set<string>();
    const scriptTagMatches = html.matchAll(
      /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
    );
    for (const match of scriptTagMatches) {
      const attrs = match[1] ?? '';
      const scriptContent = match[2] ?? '';
      if (
        !EXTERNAL_SRC_ATTR_RE.test(attrs) &&
        isRecognizedNextBootstrapScript(scriptContent)
      ) {
        sha256Set.add(await sha256CspToken(scriptContent));
      }
    }
    return { merged, tokens: Array.from(sha256Set) };
  };

  if (exceededBudget) {
    const { tokens } = await collectPrefixBootstrapHashes(chunks, total);
    let idx = 0;
    const passthrough = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (idx < chunks.length) {
          const nextChunk = chunks[idx++];
          if (nextChunk) controller.enqueue(nextChunk);
          return;
        }
        const { done, value } = await reader.read();
        if (done) {
          reader.releaseLock();
          controller.close();
        } else if (value) {
          controller.enqueue(value);
        }
      },
      async cancel(reason) {
        await reader.cancel(reason).catch(() => undefined);
        reader.releaseLock();
      },
    });
    return {
      response: new Response(passthrough, {
        status: originResponse.status,
        statusText: originResponse.statusText,
        headers: originResponse.headers,
      }),
      sha256Tokens: tokens,
    };
  }
  reader.releaseLock();
  const { merged, tokens } = await collectPrefixBootstrapHashes(chunks, total);

  return {
    response: new Response(merged, {
      status: originResponse.status,
      statusText: originResponse.statusText,
      headers: originResponse.headers,
    }),
    sha256Tokens: tokens,
  };
}
