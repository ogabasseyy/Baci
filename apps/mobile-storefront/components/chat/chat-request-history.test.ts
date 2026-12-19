import { chatRequestHistory, supportHistory } from './chat-request-history';
import type { ChatMessage } from './types';

it('resumes the handover checkpoint while excluding every staff-only turn from requests', () => {
  const checkpoint = 'ek1.02020202-2222-4444-8888-123456789012';
  const entry = { timestamp: new Date(), role: 'model' as const };
  const history: ChatMessage[] = [
    { ...entry, id: 'ai-1', text: 'Your pick', shoppingState: 'old' },
    {
      ...entry,
      id: 'ai-2',
      text: 'Staff handover',
      supportOnly: true,
      shoppingState: checkpoint,
    },
    {
      ...entry,
      id: 'user-3',
      role: 'user',
      text: 'Private comment',
      supportOnly: true,
    },
    { ...entry, id: 'ai-4', text: 'Staff answer', supportOnly: true },
  ];
  const { previous, requestBody } = chatRequestHistory(
    history,
    'How much now?'
  );
  expect(previous).toBe(checkpoint);
  expect(JSON.stringify(requestBody)).not.toMatch(/Staff|Private/);
  expect(JSON.stringify(supportHistory(history, 'How much now?'))).not.toMatch(
    /Staff|Private/
  );
});

it('carries the exact quoted option into follow-ups and support history', () => {
  const variantId = 'eeeeeeee-4444-4444-8444-444444444444';
  const history: ChatMessage[] = [
    {
      id: 'answer',
      role: 'model',
      text: 'Here is size 42.',
      timestamp: new Date(),
      events: [
        {
          type: 'present_products',
          intent: 'discover',
          title: 'Shoes',
          products: [
            {
              id: 'shoe',
              name: 'Canvas shoe',
              slug: 'canvas-shoe',
              price: 47000,
              brand: null,
              category: 'Shoes',
              description: null,
              imageUrl: null,
              hasVariants: true,
              manageStock: true,
              stock: 2,
              selection: { variant_id: variantId },
            },
          ],
        },
      ],
    },
  ];
  for (const messages of [
    chatRequestHistory(history, 'Is it in stock?').requestBody.messages,
    supportHistory(history, 'Is it in stock?'),
  ]) {
    expect(messages[0]?.content).toContain(
      JSON.stringify({ variantId }).slice(1, -1)
    );
    expect(messages[0]?.content).not.toContain('47000');
  }
});

it('retains a newer verified selection while excluding a catalogue error', () => {
  const entry = { role: 'model' as const, timestamp: new Date() };
  const history: ChatMessage[] = [
    { ...entry, id: 'model-0', text: 'First choice', shoppingState: 'saved' },
    { ...entry, id: 'error-1', text: 'Unavailable', shoppingState: 'updated' },
  ];
  const { previous, requestBody } = chatRequestHistory(history, 'How much?');
  expect(previous).toBe('updated');
  expect(requestBody.messages).not.toContainEqual({
    role: 'assistant',
    content: 'Unavailable',
  });
});
