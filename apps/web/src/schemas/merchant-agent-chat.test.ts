import { describe, expect, it } from 'vitest';
import {
  MAX_PARTS_PER_MESSAGE,
  MAX_TEXT_PART_CHARS,
  merchantAgentChatRequestSchema,
} from './merchant-agent-chat';

describe('merchantAgentChatRequestSchema', () => {
  it('accepts valid text + single image attachment requests', () => {
    const valid = merchantAgentChatRequestSchema.safeParse({
      messages: [
        {
          id: 'm-1',
          role: 'user',
          parts: [
            { type: 'text', text: 'List this product' },
            {
              type: 'file',
              mediaType: 'image/jpeg',
              url: 'data:image/jpeg;base64,AAAA',
              filename: 'photo.jpg',
            },
          ],
        },
      ],
    });
    expect(valid.success).toBe(true);
  });

  it('rejects >16 parts, >8,000-char parts, >32,000 aggregate chars, and >1 file attachment', () => {
    expect(
      merchantAgentChatRequestSchema.safeParse({
        messages: [
          {
            role: 'user',
            parts: Array.from({ length: MAX_PARTS_PER_MESSAGE + 1 }, () => ({
              type: 'text' as const,
              text: 'x',
            })),
          },
        ],
      }).success
    ).toBe(false);

    expect(
      merchantAgentChatRequestSchema.safeParse({
        messages: [
          {
            role: 'user',
            parts: [
              { type: 'text', text: 'a'.repeat(MAX_TEXT_PART_CHARS + 1) },
            ],
          },
        ],
      }).success
    ).toBe(false);

    expect(
      merchantAgentChatRequestSchema.safeParse({
        messages: Array.from({ length: 5 }, (_, idx) => ({
          id: `m-${idx}`,
          role: 'user' as const,
          parts: [{ type: 'text' as const, text: 'a'.repeat(7_000) }],
        })),
      }).success
    ).toBe(false);

    expect(
      merchantAgentChatRequestSchema.safeParse({
        messages: [
          {
            role: 'user',
            parts: [
              {
                type: 'file',
                mediaType: 'image/png',
                url: 'data:image/png;base64,AA',
              },
              {
                type: 'file',
                mediaType: 'image/png',
                url: 'data:image/png;base64,BB',
              },
            ],
          },
        ],
      }).success
    ).toBe(false);
  });

  it('rejects unsupported file mediaType and URL schemes', () => {
    expect(
      merchantAgentChatRequestSchema.safeParse({
        messages: [
          {
            role: 'user',
            parts: [
              {
                type: 'file',
                mediaType: 'application/pdf',
                url: 'https://example.com/doc.pdf',
              },
            ],
          },
        ],
      }).success
    ).toBe(false);

    expect(
      merchantAgentChatRequestSchema.safeParse({
        messages: [
          {
            role: 'user',
            parts: [
              {
                type: 'file',
                mediaType: 'image/png',
                url: 'javascript:alert(1)',
              },
            ],
          },
        ],
      }).success
    ).toBe(false);
  });
});
