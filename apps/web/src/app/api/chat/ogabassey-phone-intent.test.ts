import { appendStorefrontChatCardContext } from '@baci/shared/storefront';
import { describe, expect, it } from 'vitest';
import { getOgabasseyShoppingHistory } from './get-ogabassey-shopping-history';
import { resolveOgabasseyCommerceContext } from './ogabassey-commerce-context';
import { resolvePhoneIntent } from './ogabassey-phone-intent';

const user = (content: string) => ({ role: 'user' as const, content });

describe('Ekaette follow-ups for named phones', () => {
  it('keeps both named storage choices when the shopper says both', () => {
    const result = resolvePhoneIntent([
      user('Compare both iPhone 11 128GB and iPhone 12 256GB'),
    ]);
    expect(result?.selectionFor('iphone 11').storage).toEqual([128]);
    expect(result?.selectionFor('iphone 12').storage).toEqual([256]);
  });

  it('does not carry the first phone’s later refinement to the second', () => {
    const result = resolvePhoneIntent([
      user('Compare iPhone 11 128GB and iPhone 12 256GB'),
      user('Show the first one 128GB'),
      user('How much is the second?'),
    ]);
    expect(result?.selectionFor('iphone 12').storage).toEqual([256]);
  });

  it('fills missing card attributes from the shopper’s selection', () => {
    const shopping = [
      user('iPhone 11 128GB'),
      {
        role: 'assistant' as const,
        content: appendStorefrontChatCardContext('One option.', [
          [{ id: 'iphone-11', name: 'iPhone 11' }],
        ]),
      },
      user('Compare it with Samsung Galaxy S22 Ultra'),
    ];
    const result = resolvePhoneIntent(shopping);
    expect(result?.selectionFor('iphone 11').storage).toEqual([128]);
    expect(result?.selectionFor('galaxy s22 ultra').storage).toEqual([]);
  });

  it('selects an ordinal from the prior comparison when it precedes a new model', () => {
    const result = resolvePhoneIntent([
      user('Compare iPhone 11 and iPhone 12'),
      user('Compare the first with Samsung Galaxy S22 Ultra'),
    ]);
    expect(result?.targets).toEqual(['iphone 11', 'galaxy s22 ultra']);
    expect(result?.compareWithMissingReference).toBe(false);
  });

  it.each([
    'Compare it with Samsung Galaxy S22 Ultra 256GB',
    'Compare Samsung Galaxy S22 Ultra 256GB with it',
  ])('keeps storage attached to the right phone in %s', (prompt) => {
    const result = resolvePhoneIntent([user('iPhone 11 128GB'), user(prompt)]);
    expect(result?.selectionFor('iphone 11').storage).toEqual([128]);
    expect(result?.selectionFor('galaxy s22 ultra').storage).toEqual([256]);
  });

  it.each([
    'Compare it with Samsung Galaxy S22 Ultra',
    'Compare Samsung Galaxy S22 Ultra with it',
    'How does it compare to Samsung Galaxy S22 Ultra?',
  ])('resolves the referenced model for %s', (prompt) => {
    expect(
      resolvePhoneIntent([user('iPhone 11'), user(prompt)])?.targets
    ).toEqual(['iphone 11', 'galaxy s22 ultra']);
  });

  it.each([
    'Does iPhone 11 have Face ID?',
    'Can the iPhone 11 charge an Apple Watch wirelessly?',
  ])('lets the general responder handle %s', (prompt) => {
    expect(resolvePhoneIntent([user(prompt)])).toBeNull();
  });

  it('can compare a displayed phone with a newly named model', () => {
    const shopping = [
      user('Recommend phones for photos'),
      {
        role: 'assistant' as const,
        content: appendStorefrontChatCardContext('One option.', [
          [{ id: 'iphone-11', name: 'iPhone 11' }],
        ]),
      },
      user('Compare it with Samsung Galaxy S22 Ultra'),
    ];
    expect(resolvePhoneIntent(shopping)?.targets).toEqual([
      'iphone 11',
      'galaxy s22 ultra',
    ]);
  });
});

it('keeps catalog card order and numbered citations without keeping prior personal details', () => {
  const shopping = [
    { role: 'user' as const, content: 'Recommend phones for photos' },
    {
      role: 'assistant' as const,
      content: appendStorefrontChatCardContext(
        'Two options. Source: https://example.com/device/1234567',
        [
          [
            { id: 'b750e674-9690-4865-bb16-333221123456', name: 'iPhone 11' },
            {
              id: 'b750e674-9690-4865-bb16-333221123457',
              name: 'Galaxy S22 Ultra',
            },
          ],
        ]
      ),
    },
    user('How much is the second one?'),
  ];
  const messages = [
    { role: 'user' as const, content: 'My email is shopper@example.com' },
    ...shopping,
  ];
  expect(getOgabasseyShoppingHistory(messages)).toEqual(shopping);
  expect(resolveOgabasseyCommerceContext(shopping).guarded).toBe(false);
  expect(
    resolvePhoneIntent(getOgabasseyShoppingHistory(messages))?.targets
  ).toEqual(['galaxy s22 ultra']);
});

it('keeps an explicit delivery request as a boundary even if cards are annotated', () => {
  const request = {
    role: 'assistant' as const,
    content: appendStorefrontChatCardContext(
      'Please provide the delivery address.',
      [[{ id: 'iphone-11', name: 'iPhone 11' }]]
    ),
  };
  const latest = user('How much is that one?');
  expect(
    getOgabasseyShoppingHistory([user('iPhone 11'), request, latest])
  ).toEqual([latest]);
});

it('keeps an assistant phone declaration as a boundary', () => {
  const latest = user('How much is that one?');
  expect(
    getOgabasseyShoppingHistory([
      user('iPhone 11'),
      { role: 'assistant', content: 'Your phone number is 08012345678.' },
      latest,
    ])
  ).toEqual([latest]);
});

it.each([
  ['Infinix Note40', 'infinix note 40'],
  ['Tecno Camon40', 'tecno camon 40'],
  ['Xiaomi Redmi Note14 Pro+', 'redmi note 14 pro plus'],
  ['Realme C 75', 'realme c75'],
  ['PocoX 6', 'poco x6'],
])('normalizes local phone model %s', (name, model) => {
  expect(resolvePhoneIntent([user(`Do you sell ${name}?`)])?.targets).toEqual([
    model,
  ]);
});

it('keeps each storage choice when comparing two configurations of one model', () => {
  const result = resolvePhoneIntent([
    user('Compare iPhone 16 128GB vs iPhone 16 256GB'),
  ]);
  expect(result?.targets).toEqual(['iphone 16', 'iphone 16']);
  expect(result?.selectionFor('iphone 16', 0).storage).toEqual([128]);
  expect(result?.selectionFor('iphone 16', 1).storage).toEqual([256]);
});

it('keeps earlier comparison context after a million-naira budget', () => {
  const shopping = [
    user('Compare iPhone 11 and Galaxy S22 Ultra'),
    user('Which one can I get under ₦1000000?'),
    user('Which has the better camera?'),
  ];
  expect(getOgabasseyShoppingHistory(shopping)).toEqual(shopping);
  expect(resolveOgabasseyCommerceContext(shopping).guarded).toBe(false);
  expect(resolvePhoneIntent(shopping)?.targets).toEqual([
    'iphone 11',
    'galaxy s22 ultra',
  ]);
});

it('still isolates a phone number that appears alongside a marked naira budget', () => {
  const latest = user('What about battery life?');
  expect(
    getOgabasseyShoppingHistory([
      user('Compare iPhone 11 and Galaxy S22 Ultra'),
      user('Under ₦1000000, and 08012345678'),
      latest,
    ])
  ).toEqual([latest]);
});

it('uses displayed card order through an intervening courtesy exchange', () => {
  const shopping = [
    user('Recommend phones for photos'),
    {
      role: 'assistant' as const,
      content: appendStorefrontChatCardContext('Two options.', [
        [
          { id: 'one', name: 'iPhone 11' },
          { id: 'two', name: 'Galaxy S22 Ultra' },
        ],
      ]),
    },
    user('Thank you!'),
    { role: 'assistant' as const, content: 'You’re welcome.' },
    user('Show me the second one'),
  ];
  expect(resolvePhoneIntent(shopping)?.targets).toEqual(['galaxy s22 ultra']);
});

it.each([
  'In stock.',
  'Out of stock for immediate order.',
])('keeps named phone context after an ordinary reply: %s', (reply) => {
  const history = [
    user('iPhone 11'),
    {
      role: 'assistant' as const,
      content: appendStorefrontChatCardContext(reply, [
        [{ id: 'iphone-11', name: 'iPhone 11' }],
      ]),
    },
    user('What about the camera?'),
  ];
  expect(getOgabasseyShoppingHistory(history)).toEqual(history);
  expect(
    resolvePhoneIntent(getOgabasseyShoppingHistory(history))?.targets
  ).toEqual(['iphone 11']);
});

it.each([
  'Compare iPhone 15 vs OnePlus 12',
  'Compare OnePlus 12 with iPhone 15',
])('leaves a partially recognized comparison to the general responder: %s', (prompt) => {
  expect(resolvePhoneIntent([user(prompt)])).toBeNull();
});

it('uses the only displayed phone for a natural camera follow-up', () => {
  const result = resolvePhoneIntent([
    user('Recommend a phone'),
    {
      role: 'assistant',
      content: appendStorefrontChatCardContext('Here is one option.', [
        [{ id: 'one', name: 'iPhone 11' }],
      ]),
    },
    user('What about the camera?'),
  ]);
  expect(result?.targets).toEqual(['iphone 11']);
  expect(result?.topic).toBe('camera specifications');
});

it('does not combine three comparison operands including repeats', () => {
  expect(
    resolvePhoneIntent([
      user('iPhone 16 128GB vs iPhone 16 256GB vs iPhone 15 128GB'),
    ])
  ).toBeNull();
});

it('keeps a named phone after a non-sensitive warranty question', () => {
  const turns = [
    user('Does iPhone 15 have a warranty?'),
    {
      role: 'assistant' as const,
      content: 'Please confirm warranty with the store.',
    },
    user('What about the camera?'),
  ];
  const history = getOgabasseyShoppingHistory(turns);
  expect(history).toEqual(turns);
  expect(resolveOgabasseyCommerceContext(history).guarded).toBe(false);
  expect(resolvePhoneIntent(history)?.targets).toEqual(['iphone 15']);
});

it('lets the general responder handle collective questions about several recommended cards', () => {
  expect(
    resolvePhoneIntent([
      user('Recommend phones for photos'),
      {
        role: 'assistant',
        content: appendStorefrontChatCardContext('Here are some options.', [
          [
            { id: 'one', name: 'iPhone 11' },
            { id: 'two', name: 'Galaxy S22 Ultra' },
            { id: 'three', name: 'Google Pixel 8 Pro' },
          ],
        ]),
      },
      user('Which one is in stock?'),
    ])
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
