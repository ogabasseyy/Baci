import { expect, it } from 'vitest';
import { classifyOgabasseyChatTurn } from './classify-ogabassey-chat-turn';

it.each([
  'My phone is an iPhone 13; compare it with iPhone 15',
  'Compare iPhone 15 and Galaxy S24 for file transfer speeds',
  'Can I transfer my photos to an iPhone 15?',
  'Which phone works with Microsoft Exchange?',
  'Would a power bank work with my iPhone 15?',
  'In order to take better photos should I get iPhone 15?',
])('does not isolate a shopper question as commerce or personal data: %s', (content) => {
  expect(classifyOgabasseyChatTurn({ role: 'user', content })).toMatchObject({
    currentPersonal: false,
    currentCommerce: false,
    isolatesShoppingHistory: false,
  });
});

it.each([
  'My phone is 08012345678',
  'My phone number is the one we discussed',
  'My email is customer@example.invalid',
])('still isolates actual contact details: %s', (content) => {
  expect(classifyOgabasseyChatTurn({ role: 'user', content })).toMatchObject({
    currentPersonal: true,
    isolatesShoppingHistory: true,
  });
});

it.each([
  'Where is my order?',
  'Can I pay by bank transfer?',
  'I transferred ₦500,000',
  'Can I exchange my iPhone?',
  'Can I order an iPhone 15?',
  'How do I order?',
  'Can I transfer?',
  'I made a transfer.',
])('retains transaction handling for %s', (content) => {
  expect(classifyOgabasseyChatTurn({ role: 'user', content })).toMatchObject({
    currentCommerce: true,
    isolatesShoppingHistory: true,
  });
});

it('recognizes ranking language without isolating the shopping session', () => {
  expect(
    classifyOgabasseyChatTurn({
      role: 'user',
      content: 'Which is my number one choice?',
    })
  ).toMatchObject({ currentPersonal: false, isolatesShoppingHistory: false });
});

it('guards a current warranty question without discarding earlier shopping context', () => {
  expect(
    classifyOgabasseyChatTurn({
      role: 'user',
      content: 'Does iPhone 16 come with a warranty?',
    })
  ).toMatchObject({
    currentCommerce: true,
    isolatesShoppingHistory: false,
  });
});

it('isolates an assistant reply containing contact details', () => {
  expect(
    classifyOgabasseyChatTurn({
      role: 'assistant',
      content: 'Your contact phone number is 08012345678.',
    })
  ).toMatchObject({
    sensitiveContext: true,
    isolatesShoppingHistory: true,
  });
});

it.each([
  '1,000,000 NGN',
  '1000000 NGN',
])('keeps a budget with a suffix currency in shopping history: %s', (amount) => {
  expect(
    classifyOgabasseyChatTurn({ role: 'user', content: `Under ${amount}` })
      .isolatesShoppingHistory
  ).toBe(false);
});
it('keeps an unmarked local-currency ceiling in shopping history', () => {
  const classified = classifyOgabasseyChatTurn({
    role: 'user',
    content: 'Keep both under 1000000',
  });
  expect(classified.currentPersonal).toBe(false);
  expect(classified.isolatesShoppingHistory).toBe(false);
});

it('does not discard the selected phone when inspection advice discusses a device', () => {
  const content =
    'Have the seller remove the previous owner’s account. Check battery health on the actual phone.';
  expect(
    classifyOgabasseyChatTurn({ role: 'assistant', content })
      .isolatesShoppingHistory
  ).toBe(false);
});
it.each([
  'Please provide your phone.',
  'Share the recipient phone number.',
  'Please confirm the delivery phone.',
])('retains a privacy boundary for %s', (content) => {
  expect(
    classifyOgabasseyChatTurn({ role: 'assistant', content })
      .isolatesShoppingHistory
  ).toBe(true);
});

it.each([
  'Do you have the phone handy to check the screen?',
  'Do you have a case for your phone?',
  'Would you like the details of the cheaper option?',
  'What colour is your phone?',
  'Does the phone have enough storage?',
  'I can give you the details of both phones.',
])('does not infer contact collection from product advice: %s', (content) => {
  expect(
    classifyOgabasseyChatTurn({ role: 'assistant', content })
      .isolatesShoppingHistory
  ).toBe(false);
});
it('treats an explicit checkout action as a private step regardless of wording', () => {
  expect(
    classifyOgabasseyChatTurn({
      role: 'assistant',
      content: 'Let’s get started',
      checkoutNameRequested: true,
    }).isolatesShoppingHistory
  ).toBe(true);
});
it.each([
  'What is your phone model?',
  'Please confirm your phone storage.',
  'What is the name of the phone?',
])('allows device questions: %s', (content) => {
  expect(
    classifyOgabasseyChatTurn({ role: 'assistant', content }).collectsContact
  ).toBe(false);
});

it.each([
  '12 Admiralty Way, Lagos',
  '5B Saint-Louis Place\nAccra',
  '2A Rue du Marché, Cotonou',
  'Can you check this? 9 Old Market Lane, Enugu',
  '12 Admiralty Way, Lagos. Is it in stock?',
])('isolates pasted postal fields independently of the language of the request: %s', (content) => {
  expect(classifyOgabasseyChatTurn({ role: 'user', content })).toMatchObject({
    currentPersonal: true,
    explicitPersonal: true,
    isolatesShoppingHistory: true,
  });
});
it.each([
  'Compare iPhone 12 Pro Max, iPhone 13 Pro and iPhone 14',
  '128 GB, blue please',
  '128 GB storage, blue please',
  '65 W charger, black',
  '₦400,000, blue',
  '12,500 NGN',
  '2 laptops, 3 phones',
])('keeps catalogue operands separate from address fields: %s', (content) => {
  expect(
    classifyOgabasseyChatTurn({ role: 'user', content }).currentPersonal
  ).toBe(false);
});

it.each([
  'It saves ₦100,000 on the minimum purchase. Compare these listings.',
  'You save 120,500 with this model, depending on availability.',
  'You save 40 USD. This tablet has more storage.',
])('keeps a quoted price in its own sentence and field: %s', (content) => {
  expect(
    classifyOgabasseyChatTurn({ role: 'assistant', content }).sensitiveContext
  ).toBe(false);
});
