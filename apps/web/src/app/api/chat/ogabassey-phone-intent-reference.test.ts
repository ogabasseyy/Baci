import { expect, it } from 'vitest';
import { resolvePhoneIntent } from './ogabassey-phone-intent';

it('applies a short color refinement to the phone in older transcript-only chats', () => {
  const choice = resolvePhoneIntent([
    { role: 'user', content: 'Show me iPhone 15' },
    { role: 'user', content: 'I need blue' },
  ]);
  expect(choice?.targets).toEqual(['iphone 15']);
  expect(choice?.selectionFor('iphone 15').colors).toEqual(['blue']);
});

const user = (content: string) => ({ role: 'user' as const, content });

it.each([
  'Is the yellow 128GB in stock?',
  'Is the 128GB yellow in stock?',
])('keeps both filters on a stock follow-up: %s', (question) => {
  const intent = resolvePhoneIntent([
    user('How much is an iPhone 11?'),
    user(question),
  ]);
  expect(intent?.targets).toEqual(['iphone 11']);
  expect(intent?.selectionFor('iphone 11')).toMatchObject({
    storage: [128],
    colors: ['yellow'],
  });
});

it.each([
  'yellow 128GB',
  '128GB yellow',
])('applies a pricing refinement when the active phone was configured differently: %s', (configuration) => {
  const intent = resolvePhoneIntent([
    user('How much is an iPhone 11 in blue with 64GB?'),
    user(`How much is the ${configuration}?`),
  ]);
  expect(intent?.selectionFor('iphone 11')).toMatchObject({
    storage: [128],
    colors: ['yellow'],
  });
});

it.each([
  'Do you have the yellow 128GB?',
  'Show me the 128GB yellow.',
  'How much does the 128GB yellow cost?',
])('applies the requested configuration to the active phone: %s', (question) => {
  const intent = resolvePhoneIntent([
    user('How much is an iPhone 11 in blue with 64GB?'),
    user(question),
  ]);
  expect(intent?.selectionFor('iphone 11')).toMatchObject({
    storage: [128],
    colors: ['yellow'],
  });
});

it.each([
  'Is the yellow 128GB in stock for Black Friday?',
  'Is the yellow 128GB available for my new job?',
])('only applies options from the lookup subject: %s', (question) => {
  const intent = resolvePhoneIntent([
    user('How much is an iPhone 11?'),
    user(question),
  ]);
  expect(intent?.selectionFor('iphone 11')).toMatchObject({
    storage: [128],
    colors: ['yellow'],
    conditions: [],
  });
});

it.each([
  'Is the yellow 128GB in stock? I want it in new condition.',
  'How much does the 128GB yellow cost? I want it in new condition.',
  'Show me the yellow 128GB. I want it in new condition.',
])('combines a lookup configuration with a later reference: %s', (question) => {
  const intent = resolvePhoneIntent([
    user('How much is an iPhone 11 in blue with 64GB?'),
    user(question),
  ]);
  expect(intent?.targets).toEqual(['iphone 11']);
  expect(intent?.selectionFor('iphone 11')).toMatchObject({
    storage: [128],
    colors: ['yellow'],
    conditions: ['new'],
  });
});

it.each([
  'Do you have a PS5 in any condition?',
  'Do you have a PS5? I want it in white.',
])('does not carry the active phone into a different product lookup: %s', (question) => {
  expect(
    resolvePhoneIntent([
      user('How much is an iPhone 11 in blue with 64GB?'),
      user(question),
    ])
  ).toBeNull();
});

it.each([
  'Is the iPhone 15 available for Black Friday?',
  'The sky is blue. Is the iPhone 15 in stock?',
  'Does the iPhone 15 camera capture green birds well?',
  'Is an iPhone 15 in stock for my new job?',
  'My old phone had 64GB. Do you have the iPhone 15?',
])('keeps incidental wording out of deterministic inventory filters in %s', (question) => {
  const intent = resolvePhoneIntent([user(question)]);
  expect(intent?.targets).toEqual(['iphone 15']);
  expect(intent?.selectionFor('iphone 15', 0)).toMatchObject({
    colors: [],
    storage: [],
    conditions: [],
  });
});

it('keeps a requested full finish and prevents an exclusion from becoming a positive match', () => {
  const finish = resolvePhoneIntent([
    user('Do you have an iPhone 15 in Frosted Coral?'),
  ]);
  expect(finish?.selectionFor('iphone 15', 0).colors).toEqual([
    'frosted coral',
  ]);
  const exclusion = resolvePhoneIntent([
    user('Which iPhone 15 colours are there besides black?'),
  ]);
  expect(exclusion?.unsupportedSelection).toBe(true);
  expect(exclusion?.selectionFor('iphone 15', 0).colors).toEqual([]);
});

it.each([
  'Compare it with iPhone 16 256GB',
  'Compare iPhone 16 256GB with that one',
])('compares two configurations of the same phone across turns: %s', (text) => {
  const intent = resolvePhoneIntent([
    user('How much is iPhone 16 128GB?'),
    user(text),
  ]);
  expect(intent?.targets).toEqual(['iphone 16', 'iphone 16']);
  expect(intent?.selectionFor('iphone 16', 0).storage).toEqual([128]);
  expect(intent?.selectionFor('iphone 16', 1).storage).toEqual([256]);
});

it('checks inventory when the shopper asks whether the phone is in stock or not', () => {
  expect(
    resolvePhoneIntent([user('Is iPhone 16 in stock or not?')])
      ?.unsupportedSelection
  ).toBe(false);
  expect(
    resolvePhoneIntent([user('Is iPhone 16 in stock, but not in blue?')])
      ?.unsupportedSelection
  ).toBe(true);
});

it.each([
  'Can an iPhone 16 be used as a webcam?',
  'Compare iPhone 15 Pro and Pro Max',
  'Which is better, iPhone 15 Pro or Pro Max?',
  'How many iPhone 16 units are in stock?',
  'When will iPhone 16 be back in stock?',
  'Was iPhone 16 in stock yesterday?',
  'What’s new in iPhone 16?',
  "What's new with the iPhone 16?",
  'Do you have an iPhone 15 replacement screen?',
  'How much is an iPhone 15 replacement battery?',
  'Do you have an iPhone 15 LCD screen?',
  'iPhone 15 screen assembly',
  'Does iPhone 15 Pro support microSD cards up to 1TB?',
  'Can the iPhone 15 Pro record video files of up to 2GB?',
])('defers an intent that the exact phone path cannot answer: %s', (text) => {
  expect(resolvePhoneIntent([user(text)])).toBeNull();
});

it('does not quote the previous phone when a new price question names an unrelated subject', () => {
  expect(
    resolvePhoneIntent([user('Show me iPhone 15'), user('How much is rent?')])
  ).toBeNull();
  expect(
    resolvePhoneIntent([user('Show me iPhone 15'), user('How much?')])?.targets
  ).toEqual(['iphone 15']);
});

it.each([
  'Is the blue shirt available?',
  'Are the gaming chairs in stock?',
  'Do you have a blue shirt?',
])('does not apply a detail about another product to the previous phone: %s', (text) => {
  expect(
    resolvePhoneIntent([user('Show me iPhone 15'), user(text)])
  ).toBeNull();
});

it('forgets constraints the shopper removed in an earlier turn', () => {
  const opening = user('Show me a blue used iPhone 15 256GB');
  const reset = user('Actually, any color and any storage are fine');
  const followup = user('How much is it?');
  for (const history of [
    [opening, reset],
    [opening, reset, followup],
  ]) {
    expect(
      resolvePhoneIntent(history)?.selectionFor('iphone 15')
    ).toMatchObject({
      storage: [],
      colors: [],
      conditions: ['used'],
    });
  }
});

it('keeps both phone models while clearing their shared storage preference', () => {
  const intent = resolvePhoneIntent([
    user('Compare iPhone 15 256GB and Galaxy S22 Ultra 512GB'),
    user('Actually any storage is fine'),
    user('Which one is cheaper?'),
  ]);
  expect(intent?.targets).toEqual(['iphone 15', 'galaxy s22 ultra']);
  expect(intent?.selectionFor('iphone 15').storage).toEqual([]);
  expect(intent?.selectionFor('galaxy s22 ultra').storage).toEqual([]);
});

it.each([
  [
    'Any colours are fine',
    { storage: [256], colors: [], conditions: ['used'] },
  ],
  [
    'Actually, any capacity is fine',
    { storage: [], colors: ['blue'], conditions: ['used'] },
  ],
])('inherits the phone through the reset %s', (reset, expected) => {
  const intent = resolvePhoneIntent([
    user('Show me a blue used iPhone 15 256GB'),
    user(reset),
    user('How much?'),
  ]);
  expect(intent?.selectionFor('iphone 15')).toMatchObject(expected);
});

it('switches from iPhone 6 to the explicitly requested iPhone 6s', () => {
  expect(
    resolvePhoneIntent([user('Show iPhone 6'), user('Show iPhone 6s')])?.targets
  ).toEqual(['iphone 6s']);
});

it('does not recover the previous model for an unrecognized named iPhone', () => {
  expect(
    resolvePhoneIntent([user('Show iPhone 11'), user('Show iPhone 99z')])
  ).toBeNull();
});

it('applies shared comparison conditions without replacing individual options in the current turn or follow-up', () => {
  const request = user(
    'Compare iPhone 15 128GB in black and Galaxy S24 256GB in blue, both used'
  );
  for (const messages of [
    [request],
    [request, user('Which one is in stock?')],
  ]) {
    const intent = resolvePhoneIntent(messages);
    expect(intent?.targets).toEqual(['iphone 15', 'galaxy s24']);
    expect(
      intent?.targets.map((model, index) => intent.selectionFor(model, index))
    ).toMatchObject([
      { storage: [128], colors: ['black'], conditions: ['used'] },
      { storage: [256], colors: ['blue'], conditions: ['used'] },
    ]);
  }
});
