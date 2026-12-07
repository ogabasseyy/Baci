import type { AgentScreenContext } from '@baci/shared/contracts';
import type { UIMessage } from 'ai';

export const MAX_AGENT_HISTORY_MESSAGES = 16;
// Comfortably under proxy.ts's hard 2 MiB Content-Length cap.
export const MAX_AGENT_REQUEST_BYTES = 1_600_000;
// Matches server `/api/merchant/agent` validation limits.
export const MAX_AGENT_TOTAL_TEXT_CHARS = 32_000;
export const MAX_AGENT_PARTS_PER_MESSAGE = 16;
export const MAX_AGENT_TEXT_PART_CHARS = 8_000;

export class AgentPayloadTooLargeError extends Error {
  constructor(
    message = 'This message or photo is too large to send right now. Please shorten it or choose a smaller image.'
  ) {
    super(message);
    this.name = 'AgentPayloadTooLargeError';
  }
}

function isTextOrReasoningPart(
  part: UIMessage['parts'][number]
): part is UIMessage['parts'][number] & { text: string } {
  return (
    (part.type === 'text' || part.type === 'reasoning') &&
    'text' in part &&
    typeof part.text === 'string'
  );
}

function countTotalTextChars(messages: readonly UIMessage[]): number {
  let total = 0;
  for (const msg of messages) {
    for (const part of msg.parts ?? []) {
      if (isTextOrReasoningPart(part)) {
        total += part.text.length;
      }
    }
  }
  return total;
}

function hasOversizedTextPart(
  message: UIMessage,
  maxPartChars: number
): boolean {
  return (message.parts ?? []).some(
    (part) => isTextOrReasoningPart(part) && part.text.length > maxPartChars
  );
}

function utf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).byteLength;
  }
  return value.length * 2;
}

function stripTransientPartsFromMessage(
  message: UIMessage,
  keepFiles: boolean,
  isLatestMessage: boolean,
  maxPartsPerMessage: number,
  maxTextPartChars: number
): UIMessage | null {
  const filteredParts = (message.parts ?? []).filter((part) => {
    if (part.type === 'data-spec') return false;
    if (!keepFiles && part.type === 'file') return false;
    return true;
  });

  if (isLatestMessage) {
    if (
      filteredParts.length > maxPartsPerMessage ||
      filteredParts.some(
        (part) =>
          isTextOrReasoningPart(part) && part.text.length > maxTextPartChars
      )
    ) {
      throw new AgentPayloadTooLargeError();
    }
  } else if (
    filteredParts.length > maxPartsPerMessage ||
    hasOversizedTextPart({ ...message, parts: filteredParts }, maxTextPartChars)
  ) {
    // Prune incompatible historical messages (e.g. oversized assistant replies)
    // so subsequent short user turns are not rejected with HTTP 400.
    return null;
  }

  return {
    ...message,
    parts:
      filteredParts.length > 0
        ? filteredParts
        : [
            {
              type: 'text',
              text:
                message.role === 'assistant'
                  ? '[Interactive card rendered]'
                  : '[Previous photo attachment omitted]',
            },
          ],
  };
}

/**
 * Bounds outgoing `/api/merchant/agent` POST payloads to match server limits:
 * 1. Keeps at most the last 16 messages.
 * 2. Strips `file` parts from earlier turns, keeping photo attachments ONLY on
 *    the latest user turn.
 * 3. Prunes historical messages exceeding per-message part count (16) or
 *    per-part text/reasoning length (8,000 chars), while rejecting oversized
 *    latest prompts locally.
 * 4. Progressively drops oldest history turns if serialized UTF-8 JSON exceeds
 *    `MAX_AGENT_REQUEST_BYTES` (1.6 MiB) or aggregate text exceeds 32,000 chars.
 */
export function prepareAgentRequestBody(input: {
  messages: readonly UIMessage[];
  screenContext: AgentScreenContext | null;
  maxMessages?: number;
  maxBytes?: number;
  maxTextChars?: number;
  maxPartsPerMessage?: number;
  maxTextPartChars?: number;
}): {
  messages: UIMessage[];
  screenContext?: AgentScreenContext;
} {
  const maxMessages = input.maxMessages ?? MAX_AGENT_HISTORY_MESSAGES;
  const maxBytes = input.maxBytes ?? MAX_AGENT_REQUEST_BYTES;
  const maxTextChars = input.maxTextChars ?? MAX_AGENT_TOTAL_TEXT_CHARS;
  const maxPartsPerMessage =
    input.maxPartsPerMessage ?? MAX_AGENT_PARTS_PER_MESSAGE;
  const maxTextPartChars = input.maxTextPartChars ?? MAX_AGENT_TEXT_PART_CHARS;

  const recent = input.messages.slice(-maxMessages);
  let lastUserIndex = -1;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    if (recent[i]?.role === 'user') {
      lastUserIndex = i;
      break;
    }
  }

  let bounded: UIMessage[] = [];
  for (let index = 0; index < recent.length; index += 1) {
    const message = recent[index];
    if (!message) continue;
    const isLatestMessage = index === recent.length - 1;
    const normalized = stripTransientPartsFromMessage(
      message,
      index === lastUserIndex,
      isLatestMessage,
      maxPartsPerMessage,
      maxTextPartChars
    );
    if (normalized) {
      bounded.push(normalized);
    }
  }

  const buildPayload = (msgs: UIMessage[]) => ({
    messages: msgs,
    ...(input.screenContext ? { screenContext: input.screenContext } : {}),
  });

  while (
    bounded.length > 1 &&
    (utf8ByteLength(JSON.stringify(buildPayload(bounded))) > maxBytes ||
      countTotalTextChars(bounded) > maxTextChars)
  ) {
    bounded = bounded.slice(1);
  }

  const finalPayload = buildPayload(bounded);
  if (
    utf8ByteLength(JSON.stringify(finalPayload)) > maxBytes ||
    countTotalTextChars(bounded) > maxTextChars
  ) {
    throw new AgentPayloadTooLargeError();
  }

  return finalPayload;
}
