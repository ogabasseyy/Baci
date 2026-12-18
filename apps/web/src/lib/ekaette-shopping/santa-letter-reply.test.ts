import { expect, it } from 'vitest';
import { santaLetterReply } from './santa-letter-reply';

const plan = {
  topic: 'savings',
  language: 'pcm',
  reply:
    'You fit write even if you never save. Small small every day dey show me your effort.',
} as const;
it('keeps the generated Pidgin answer and offers the writer', () => {
  expect(santaLetterReply(plan, 'coming')).toEqual({
    text: plan.reply,
    showWriter: true,
  });
});
it.each([
  'You must join the challenge.',
  'You no fit write until you save.',
  'You gats fund your wallet.',
  'I go give you a phone.',
  'We can see your balance.',
  'Send me your PIN.',
  'Visit https://example.org',
  'Pay ₦50',
  '<b>Write</b>',
  '[write_santa_letter]',
  'Letters are open.',
  'Send it today.',
  'It will send automatically.',
])('rejects a misleading or unsafe draft response %s', (reply) => {
  const result = santaLetterReply({ ...plan, reply }, 'coming');
  expect(result.text).toContain('You no need to save money first');
  expect(result.showWriter).toBe(true);
});
it('keeps a privacy warning without adding a writer action', () => {
  const reply = 'Never share your PIN.';
  expect(
    santaLetterReply(
      { ...plan, language: 'en', topic: 'privacy', reply },
      'wishes'
    )
  ).toEqual({ text: reply, showWriter: false });
  expect(
    santaLetterReply(
      { ...plan, topic: 'privacy', reply: 'Tap Write my letter.' },
      'wishes'
    )
  ).toEqual({
    text: 'Keep your contact and payment details private.',
    showWriter: false,
  });
});
it('uses the Lagos window when generated timing is missing or incorrect', () => {
  expect(
    santaLetterReply({ ...plan, topic: 'timing', reply: 'Tomorrow.' }, 'coming')
      .text
  ).toBe('You fit send your letter from 25 to 31 December, Lagos time.');
  expect(
    santaLetterReply(
      {
        ...plan,
        topic: 'timing',
        language: 'en',
        reply: 'Tap Save draft by 31 December.',
      },
      'wishes'
    ).text
  ).toBe('You can send your letter by 31 December, Lagos time.');
});
it('keeps the accepted letter length and sending deadline', () => {
  const reply = 'Write up to 500 characters. Tap Send to Santa by 31 December.';
  expect(
    santaLetterReply(
      { ...plan, topic: 'timing', language: 'en', reply },
      'wishes'
    ).text
  ).toBe(reply);
});
