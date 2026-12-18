import z from 'zod';

export const MAX_CHAT_MESSAGES = 50;

export const agenticChatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant', 'system']),
        content: z.string().min(1).max(10000),
      })
    )
    .min(1)
    .max(MAX_CHAT_MESSAGES),
  sessionId: z
    .string()
    .trim()
    .min(16)
    .max(128)
    .regex(/^[A-Za-z0-9:_-]+$/)
    .optional(),
});
