import { expect, it } from 'vitest';
import { hasOgabasseyTransactionalIntent } from './has-ogabassey-transactional-intent';

it.each([
  'Which phone delivers better battery life?',
  'Can iPhone 15 track a run without a watch?',
  'Does Galaxy S24 support sleep tracking?',
  'What is included in the iPhone 15 software package?',
  'Compare the phones for file transfer speeds',
  'Which phone supports Microsoft Exchange?',
  'Does it work with a power bank?',
  'Does the iPhone support USB-C power delivery?',
])('keeps product questions outside transaction handling: %s', (text) => {
  expect(hasOgabasseyTransactionalIntent(text)).toBe(false);
});

it.each([
  'Do you deliver to Lagos?',
  'Can you deliver?',
  'What are your delivery fees?',
  'How long until it arrives?',
  'Compare the iPhone 13 and Samsung Galaxy S24 and Lagos delivery',
  'What about Akwa Ibom shipping?',
  'Abuja same-day delivery?',
  'When will my package arrive?',
  'Can you track this order?',
  'Can I have the tracking number?',
  'Can I pay by bank transfer?',
  'I made a transfer.',
  'Where is my order?',
  'Can I exchange my iPhone?',
])('keeps store transactions and delivery requests guarded: %s', (text) => {
  expect(hasOgabasseyTransactionalIntent(text)).toBe(true);
});
