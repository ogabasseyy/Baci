import { expect, it } from 'vitest';
import { storefrontConversation } from './storefront-conversation';

it('keeps decisions separate from support-only text even after an acknowledgement', () => {
  const reply = {
    role: 'model',
    text: 'handover',
    shoppingState: 'updated',
    supportOnly: true,
  };
  const { previous, transcript } = storefrontConversation(
    [
      { role: 'model', text: 'old', shoppingState: 'old' },
      reply,
      { role: 'model', text: 'Staff response', supportOnly: true },
      { role: 'user', text: 'thanks' },
      { role: 'model', text: 'welcome' },
    ],
    () => false,
    () => false
  );
  expect(previous?.shoppingState).toBe('updated');
  expect(transcript.map((message) => message.text)).toEqual([
    'old',
    'thanks',
    'welcome',
  ]);
});

it('keeps a completed service exchange out of subsequent conversations', () => {
  const result = storefrontConversation(
    [
      { role: 'user', text: 'Where is my order?' },
      {
        role: 'model',
        text: 'Open Orders',
        endsService: true,
        shoppingState: 'finished',
      },
      { role: 'user', text: 'Gaming laptop' },
      { role: 'model', text: 'One item shown', shoppingState: 'catalogue' },
    ],
    () => false,
    () => false
  );
  expect(result.transcript.map((t) => t.text)).toEqual([
    'Gaming laptop',
    'One item shown',
  ]);
  expect(result.previous?.shoppingState).toBe('catalogue');
});

it('keeps the server checkpoint but excludes an unavailable answer and ignores its service boundary', () => {
  const { previous, transcript } = storefrontConversation(
    [
      { role: 'model', text: 'Confirmed', shoppingState: 'valid' },
      { role: 'user', text: 'Can you give me some help?' },
      {
        role: 'model',
        text: 'Failed',
        shoppingState: 'updated',
        endsService: true,
      },
    ],
    (turn) => turn.text === 'Failed',
    () => false
  );
  expect(previous?.shoppingState).toBe('updated');
  expect(transcript.map((turn) => turn.text)).toEqual([
    'Confirmed',
    'Can you give me some help?',
  ]);
});
