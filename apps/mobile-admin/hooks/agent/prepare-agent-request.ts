import type { AgentScreenContext } from '@baci/shared/contracts';
import type { UIMessage } from 'ai';

export const MAX_AGENT_HISTORY_MESSAGES = 16;
// Comfortably under proxy.ts's hard 2 MiB Content-Length cap.
export const MAX_AGENT_REQUEST_BYTES = 1_600_000;
// Matches server `/api/merchant/agent` aggregate text/reasoning character budget.
export const MAX_AGENT_TOTAL_TEXT_CHARS = 32_000;
export const MAX_AGENT_PARTS_PER_MESSAGE = 24;

export class AgentPayloadTooLargeError extends Error {
  constructor(
    message = 'This message or photo is too large to send right now. Please shorten it or choose a smaller image.'
  ) {
    super(message);
    this.name = 'AgentPayloadTooLargeError';
  }
}

function countTotalTextChars(messages: readonly UIMessage[]): number {
  let total = 0;
  for (const msg of messages) {
    for (const part of msg.parts ?? []) {
      if (
        (part.type === 'text' || part.type === 'reasoning') &&
        'text' in part &&
        typeof part.text === 'string'
      ) {
        total += part.text.length;
      }
    }
  }
  return total;
}

function utf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).byteLength;
  }
  return value.length * 2;
}

function stripTransientPartsFromMessage(
  message: UIMessage,
  keepFiles: boolean
): UIMessage {
  const filteredParts = (message.parts ?? [])
    .filter((part) => {
      if (part.type === 'data-spec') return false;
      if (!keepFiles && part.type === 'file') return false;
      return true;
    })
    .slice(-MAX_AGENT_PARTS_PER_MESSAGE);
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
 * Bounds outgoing `/api/merchant/agent` POST payloads:
 * 1. Keeps at most the last 16 messages.
 * 2. Strips `file` parts from ALL earlier turns, keeping photo attachments
 *    ONLY on the latest user turn.
 * 3. Progressively drops oldest history turns if serialized UTF-8 JSON exceeds
 *    `MAX_AGENT_REQUEST_BYTES` (1.6 MiB).
 */
export function prepareAgentRequestBody(input: {
  messages: readonly UIMessage[];
  screenContext: AgentScreenContext | null;
  maxMessages?: number;
  maxBytes?: number;
  maxTextChars?: number;
}): {
  messages: UIMessage[];
  screenContext?: AgentScreenContext;
} {
  const maxMessages = input.maxMessages ?? MAX_AGENT_HISTORY_MESSAGES;
  const maxBytes = input.maxBytes ?? MAX_AGENT_REQUEST_BYTES;
  const maxTextChars = input.maxTextChars ?? MAX_AGENT_TOTAL_TEXT_CHARS;

  const recent = input.messages.slice(-maxMessages);
  let lastUserIndex = -1;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    if (recent[i]?.role === 'user') {
      lastUserIndex = i;
      break;
    }
  }

  let bounded = recent.map((message, index) =>
    stripTransientPartsFromMessage(message, index === lastUserIndex)
  );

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
