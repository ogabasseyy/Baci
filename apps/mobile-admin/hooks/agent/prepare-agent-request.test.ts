import type { UIMessage } from 'ai';
import { describe, expect, it } from 'vitest';
import {
  AgentPayloadTooLargeError,
  MAX_AGENT_HISTORY_MESSAGES,
  prepareAgentRequestBody,
} from './prepare-agent-request';

function makeUserText(id: string, text: string): UIMessage {
  return {
    id,
    role: 'user',
    parts: [{ type: 'text', text }],
  };
}

describe('prepareAgentRequestBody', () => {
  it('caps history to 16 messages and strips file parts from older turns only', () => {
    const messages: UIMessage[] = [];
    for (let i = 0; i < 20; i += 1) {
      messages.push(makeUserText(`m-${i}`, `Turn ${i}`));
    }
    messages.push({
      id: 'photo-turn-1',
      role: 'user',
      parts: [
        { type: 'text', text: 'First photo' },
        {
          type: 'file',
          mediaType: 'image/jpeg',
          url: `data:image/jpeg;base64,${'A'.repeat(2000)}`,
        },
      ],
    });
    messages.push({
      id: 'assistant-1',
      role: 'assistant',
      parts: [{ type: 'text', text: 'Draft ready' }],
    });
    messages.push({
      id: 'photo-turn-2',
      role: 'user',
      parts: [
        { type: 'text', text: 'Second photo' },
        {
          type: 'file',
          mediaType: 'image/jpeg',
          url: `data:image/jpeg;base64,${'B'.repeat(2000)}`,
        },
      ],
    });

    const result = prepareAgentRequestBody({
      messages,
      screenContext: null,
    });

    expect(result.messages).toHaveLength(MAX_AGENT_HISTORY_MESSAGES);
    const turn1 = result.messages.find((m) => m.id === 'photo-turn-1');
    const turn2 = result.messages.find((m) => m.id === 'photo-turn-2');
    expect(turn1?.parts.some((p) => p.type === 'file')).toBe(false);
    expect(turn2?.parts.some((p) => p.type === 'file')).toBe(true);
  });

  it('drops oldest turns when serialized body exceeds maxBytes and throws if latest turn alone exceeds cap', () => {
    const messages: UIMessage[] = [
      makeUserText('old-1', 'x'.repeat(400)),
      makeUserText('old-2', 'y'.repeat(400)),
      makeUserText('latest', 'z'.repeat(100)),
    ];

    const trimmed = prepareAgentRequestBody({
      messages,
      screenContext: null,
      maxBytes: 350,
    });
    expect(trimmed.messages.map((m) => m.id)).toEqual(['latest']);

    expect(() =>
      prepareAgentRequestBody({
        messages: [makeUserText('huge', 'h'.repeat(1000))],
        screenContext: null,
        maxBytes: 200,
      })
    ).toThrow(AgentPayloadTooLargeError);
  });

  it('prunes historical messages exceeding 16 parts or 8,000-char parts so subsequent short prompts succeed', () => {
    const oversizedAssistant: UIMessage = {
      id: 'assistant-oversized',
      role: 'assistant',
      parts: [{ type: 'text', text: 'a'.repeat(8_001) }],
    };
    const manyPartsAssistant: UIMessage = {
      id: 'assistant-17-parts',
      role: 'assistant',
      parts: Array.from({ length: 17 }, (_, i) => ({
        type: 'text' as const,
        text: `part-${i}`,
      })),
    };
    const latest = makeUserText('latest-short', 'Show my orders');

    const result = prepareAgentRequestBody({
      messages: [oversizedAssistant, manyPartsAssistant, latest],
      screenContext: null,
    });

    expect(result.messages.map((m) => m.id)).toEqual(['latest-short']);
  });

  it('rejects oversized latest prompts exceeding 8,000 chars or 16 parts locally', () => {
    expect(() =>
      prepareAgentRequestBody({
        messages: [makeUserText('too-long', 'x'.repeat(8_001))],
        screenContext: null,
      })
    ).toThrow(AgentPayloadTooLargeError);

    expect(() =>
      prepareAgentRequestBody({
        messages: [
          {
            id: 'too-many-parts',
            role: 'user',
            parts: Array.from({ length: 17 }, (_, i) => ({
              type: 'text' as const,
              text: `p-${i}`,
            })),
          },
        ],
        screenContext: null,
      })
    ).toThrow(AgentPayloadTooLargeError);
  });
});
