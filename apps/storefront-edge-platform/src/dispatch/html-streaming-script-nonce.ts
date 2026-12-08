const EXTERNAL_SRC_ATTR_RE = /\bsrc\s*=/i;
const STRIP_NONCE_ATTR_RE = /\s*\bnonce\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"'=]+)/gi;
const OPEN_SCRIPT_RE = /<script(?=[>\s/])/i;
const CLOSE_SCRIPT_RE = /<\/script\s*>/i;
const MAX_BUFFERED_SCRIPT_CHARS = 8 * 1024 * 1024;
const MAX_OPEN_TAG_CHARS = 32_768;

function generateCryptographicCspNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function findTrailingPartialTagIndex(text: string): number {
  const tailStart = Math.max(0, text.length - 8);
  const lt = text.lastIndexOf('<');
  if (lt < tailStart) return -1;
  const suffix = text.slice(lt).toLowerCase();
  return '<script'.startsWith(suffix) ? lt : -1;
}

/**
 * Streams an oversized (`> 8 MiB`) HTML response in O(1) bounded memory while
 * authorizing ONLY recognized Next.js Flight / React Fizz inline bootstrap
 * scripts via a fresh 128-bit per-response CSP nonce (`'nonce-<b64>'`).
 * Any pre-existing `nonce=` attributes on unrecognized inline `<script>` tags
 * are stripped so unapproved scripts remain blocked by CSP.
 */
export function createStreamingInlineScriptNonceResponse(options: {
  originResponse: Response;
  prefixChunks: Uint8Array[];
  reader: ReadableStreamDefaultReader<Uint8Array>;
  isRecognizedInlineScript: (scriptBody: string) => boolean;
}): { response: Response; nonceToken: string } {
  const nonce = generateCryptographicCspNonce();
  const queue = options.prefixChunks;
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let carry = '';
  let streamDone = false;

  const transformCarry = (flushAll: boolean): string => {
    let out = '';
    while (carry.length > 0) {
      const openMatch = OPEN_SCRIPT_RE.exec(carry);
      if (!openMatch) {
        if (flushAll) {
          out += carry;
          carry = '';
          break;
        }
        const partialIdx = findTrailingPartialTagIndex(carry);
        if (partialIdx >= 0) {
          out += carry.slice(0, partialIdx);
          carry = carry.slice(partialIdx);
        } else {
          out += carry;
          carry = '';
        }
        break;
      }

      if (openMatch.index > 0) {
        out += carry.slice(0, openMatch.index);
        carry = carry.slice(openMatch.index);
      }

      const gtIdx = carry.indexOf('>', 7);
      if (gtIdx < 0) {
        if (!flushAll) {
          if (carry.length > MAX_OPEN_TAG_CHARS) {
            throw new Error('INLINE_SCRIPT_OPEN_TAG_BUDGET_EXCEEDED');
          }
          break;
        }
        out += carry.replace(STRIP_NONCE_ATTR_RE, '');
        carry = '';
        break;
      }

      const rawAttrs = carry.slice(7, gtIdx);
      const cleanAttrs = rawAttrs.replace(STRIP_NONCE_ATTR_RE, '');
      const afterOpen = carry.slice(gtIdx + 1);
      const closeMatch = CLOSE_SCRIPT_RE.exec(afterOpen);
      if (!closeMatch) {
        if (!flushAll) {
          if (carry.length > MAX_BUFFERED_SCRIPT_CHARS) {
            throw new Error('INLINE_SCRIPT_TAG_BUDGET_EXCEEDED');
          }
          break;
        }
        out += `<script${cleanAttrs}>${afterOpen}`;
        carry = '';
        break;
      }

      const scriptBody = afterOpen.slice(0, closeMatch.index);
      const closeTag = closeMatch[0];
      carry = afterOpen.slice(closeMatch.index + closeTag.length);

      const isApproved =
        !EXTERNAL_SRC_ATTR_RE.test(cleanAttrs) &&
        !/<script/i.test(scriptBody) &&
        options.isRecognizedInlineScript(scriptBody);
      out += isApproved
        ? `<script nonce="${nonce}"${cleanAttrs}>${scriptBody}</script>`
        : `<script${cleanAttrs}>${scriptBody}</script>`;
    }
    return out;
  };

  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (!streamDone) {
          let chunk = queue.shift();
          if (!chunk) {
            const next = await options.reader.read();
            if (next.done) {
              streamDone = true;
              options.reader.releaseLock();
              carry += decoder.decode();
              const tail = transformCarry(true);
              if (tail) controller.enqueue(encoder.encode(tail));
              controller.close();
              return;
            }
            chunk = next.value;
          }
          if (!chunk || chunk.byteLength === 0) continue;
          carry += decoder.decode(chunk, { stream: true });
          const emitted = transformCarry(false);
          if (emitted) {
            controller.enqueue(encoder.encode(emitted));
            return;
          }
        }
      } catch (err) {
        queue.length = 0;
        carry = '';
        await options.reader.cancel().catch(() => undefined);
        try {
          options.reader.releaseLock();
        } catch {
          // Reader lock may already be released.
        }
        throw err;
      }
    },
    async cancel(reason) {
      queue.length = 0;
      carry = '';
      await options.reader.cancel(reason).catch(() => undefined);
      options.reader.releaseLock();
    },
  });

  const outHeaders = new Headers(options.originResponse.headers);
  outHeaders.delete('content-length');
  outHeaders.delete('content-encoding');

  return {
    response: new Response(body, {
      status: options.originResponse.status,
      statusText: options.originResponse.statusText,
      headers: outHeaders,
    }),
    nonceToken: `'nonce-${nonce}'`,
  };
}
