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
  'Does it support Apple Pay?',
  'Can this phone use Google Pay?',
  'Is tap to pay available on this phone?',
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
  'Can I pay cash?',
  'Can I pay with my debit card?',
  'Do you accept Apple Pay?',
  'Can I use Google Pay at checkout?',
  'How do I pay?',
  'I want to pay now',
  'Can I use Pay Small Small?',
  'I made a transfer.',
  'Where is my order?',
  'Can I exchange my iPhone?',
])('keeps store transactions and delivery requests guarded: %s', (text) => {
  expect(hasOgabasseyTransactionalIntent(text)).toBe(true);
});
