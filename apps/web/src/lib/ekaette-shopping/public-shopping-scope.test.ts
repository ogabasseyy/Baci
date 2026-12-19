import { expect, it } from 'vitest';
import { publicShoppingScope } from './public-shopping-scope';
import { shoppingBrief } from './shopping-evidence';
import { shoppingProvider } from './shopping-provider';

function interpreted(...args: Parameters<typeof publicShoppingScope>) {
  return shoppingProvider.run(() => {
    shoppingProvider.setAdvice({
      action: 'recommend',
      priority: 'camera',
      subject: null,
    });
    return publicShoppingScope(...args);
  });
}
const user = (content: string) => ({ role: 'user' as const, content });
it('requires a public product reference and checks every preceding user turn', () => {
  const product = user('Compare the iPhone 13 and iPhone 12 for photos');
  expect(interpreted([product])).toBe(true);
  expect(publicShoppingScope([user('My address is private'), product])).toBe(
    false
  );
  expect(
    publicShoppingScope([product, user('What is my wallet balance?')])
  ).toBe(false);
  expect(publicShoppingScope([user('What is the price?')])).toBe(false);
});

it('respects admitted public uses across the entire discussion without allowing recipient names', () => {
  const first = user(
    'Which used iPhone would you choose for family photos under ₦400k, iPhone 12 or iPhone 13?'
  );
  const second = user(
    'What’s new in the iPhone 13 camera compared with the iPhone 12?'
  );
  expect(interpreted([first])).toBe(true);
  expect(
    interpreted([first, second, user('How much is the one you recommended?')])
  ).toBe(true);
  for (const recipient of ['max white', 'Will Green']) {
    const brief = shoppingBrief(`iPhone 13 for ${recipient}`, 'NGN');
    expect(brief.models).toEqual(['iphone 13']);
    expect(brief.options.colors).toEqual([]);
    expect(JSON.stringify(brief)).not.toMatch(/white|green|will|max/i);
  }
  expect(interpreted([user('Show phones for recording videos')])).toBe(true);
});

it.each([
  'Which phone will handle shooting skits all day outdoors?',
  'My priority is battery life. Which phone should I buy?',
  'My phone is an iPhone 12. Should I upgrade?',
  'iPhone 13 128GB',
  'Compare iPhone 13 128GB with iPhone 14 256 GB',
  'QA 4922. I am comparing two phones for battery life. Which would you suggest?',
  'I’m a field journalist. Which phone copes with unreliable electricity?',
  'I dey shoot skits outside all day, which phone go last?',
  'A laptop for rendering architectural walkthroughs?',
])('screens shopping context independently of vocabulary: %s', (text) => {
  expect(interpreted([user(text)])).toBe(true);
});
it.each([
  'My address is Fleet Street',
  'My account was charged',
  'Text me on 08012345678',
  'customer@example.com',
  'pay by card',
  'order #123456',
])('rejects sensitive history before forwarding product turns: %s', (text) => {
  expect(
    publicShoppingScope([user(text), user('Which phone should I get?')])
  ).toBe(false);
});
it.each([
  'My username is shopper123.',
  'Message me on instagram at shopper123.',
  'Find me on social media as buyer22.',
  'My login code is 4321.',
  'My transfer reference is abc123.',
  'My confirmation code is xyz.',
  'Send it to 12 allen avenue ikeja.',
  'ship to my office in agbara',
  'I live at 42 coca cola road',
  'My whatsapp is zero eight zero',
  'Deliver it to Ikeja',
  'Call me at home',
  'Flat 2 Block C Lekki',
])('excludes contact and destination context from the whole discussion: %s', (content) => {
  const product = user('Which phone should I buy?');
  expect(publicShoppingScope([user(`${product.content} ${content}`)])).toBe(
    false
  );
  expect(publicShoppingScope([user(content), product])).toBe(false);
});
it('rejects a client assertion of a pending budget without a server receipt', () => {
  expect(
    publicShoppingScope([user('₦400k')], {
      version: 1,
      targets: [],
      budget: null,
      coaching: {
        priority: 'camera',
        researchFocus: 'video',
        missingDecisionInput: 'budget',
      },
    })
  ).toBe(false);
});

it('excludes payments and opaque checkpoint values even during coaching', () => {
  const prior = {
    version: 1 as const,
    targets: [],
    budget: null,
    coaching: { priority: null, missingDecisionInput: 'budget' as const },
  };
  expect(
    publicShoppingScope(
      [{ role: 'assistant', content: 'How much was debited?' }, user('₦400k')],
      prior
    )
  ).toBe(false);
  expect(
    publicShoppingScope([user('₦400k')], {
      ...prior,
      coaching: { priority: null, missingDecisionInput: 'candidates' },
    })
  ).toBe(false);
  expect(
    publicShoppingScope([user('iPhone 12 or iPhone 13?')], {
      ...prior,
      coaching: { ...prior.coaching, requirements: { storage: [4922] } },
    })
  ).toBe(false);
});

it('requires the corresponding shopping question for money in a transcript', () => {
  const prior = {
    version: 1 as const,
    targets: [],
    budget: null,
    coaching: { priority: null, missingDecisionInput: 'budget' as const },
  };
  expect(
    publicShoppingScope(
      [
        { role: 'assistant', content: 'How much did you deposit?' },
        user('₦400k'),
      ],
      prior
    )
  ).toBe(false);
  expect(
    publicShoppingScope(
      [
        { role: 'assistant', content: 'How much would you like to spend?' },
        user('₦400k'),
        user('Any colour is fine.'),
      ],
      {
        ...prior,
        budget: { amount: 400000, currency: 'NGN', exclusive: false },
        coaching: { priority: null, missingDecisionInput: 'candidates' },
      }
    )
  ).toBe(false);
});
it('excludes amounts with a suffix after a deposit question', () => {
  expect(
    publicShoppingScope(
      [
        { role: 'assistant', content: 'How much did you deposit?' },
        user('50 naira'),
      ],
      {
        version: 1,
        targets: [],
        budget: null,
        coaching: { priority: null, missingDecisionInput: 'budget' },
      }
    )
  ).toBe(false);
});

it('does not infer a budget slot from copied prompts', () => {
  expect(
    publicShoppingScope([
      { role: 'assistant', content: 'How much would you like to spend?' },
      user('₦400k'),
    ])
  ).toBe(false);
});
it('does not forward answers to contact prompts', () => {
  expect(
    publicShoppingScope([
      user('Which phone should I buy?'),
      { role: 'assistant', content: 'What is your Instagram handle?' },
      user('blue-camera'),
    ])
  ).toBe(false);
});

it.each([
  '256GB',
  'iPhone13',
  'iPhone 13',
  '256 GB',
])('does not turn a separate personal identifier into product evidence %s', (id) => {
  const brief = shoppingBrief(
    `Which phone should I buy? My Kik username is ${id}.`,
    'NGN',
    { action: 'recommend', subject: null, priority: 'camera' }
  );
  expect(brief.options.storage).toEqual([]);
  expect(brief.models).toEqual([]);
});
it('distinguishes supported product classes without copying a shopper sentence', () => {
  const laptop = shoppingBrief('Recommend a laptop for AutoCAD', 'NGN');
  const phone = shoppingBrief('Recommend a phone for photography', 'NGN');
  expect(laptop.category).toBe('laptops');
  expect(phone.category).toBe('phones');
});
it.each([
  '4922',
  '512',
  '400000',
])('does not authorize a bare alias as a budget: %s', (id) => {
  const brief = shoppingBrief(`iPhone 13. Find me on X under ${id}`, 'NGN');
  expect(brief.budget).toBeUndefined();
  expect(JSON.stringify(brief)).not.toContain(id);
});
it('keeps capacities scoped to the individual models during comparison', () => {
  const brief = shoppingBrief(
    'Compare iPhone 13 128GB with iPhone 14 256GB',
    'NGN',
    { action: 'compare', priority: null, subject: null }
  );
  expect(brief.models).toEqual(['iphone 13', 'iphone 14']);
  expect(brief.selections).toMatchObject([
    { model: 'iphone 13', storage: [128] },
    { model: 'iphone 14', storage: [256] },
  ]);
});
it.each([
  'iPhone 13. I was debited less than ₦50,000.',
  'iPhone 13 and my card was debited under ₦50,000.',
  'I sent a transfer under ₦50,000 for the phone.',
])('keeps unrelated financial amounts out when interpretation abstains: %s', (content) => {
  expect(shoppingBrief(content, 'NGN').budget).toBeUndefined();
});
it('does not infer a comparison from a pair of usernames on abstention', () => {
  const content = 'Usernames: iphone13 or iphone14';
  expect(publicShoppingScope([user(content)])).toBe(false);
  expect(shoppingBrief(content, 'NGN').models).toEqual([]);
});

it('binds a spending limit to the catalogue selection independently of a private hint', () => {
  const hint = {
    action: 'recommend',
    priority: 'camera',
    subject: null,
  } as const;
  for (const question of [
    'Which phone should I buy if my rent is under ₦300,000?',
    'Find me a phone, I paid my bills under ₦300k.',
    'My phone bill is under ₦300k.',
  ]) {
    expect(shoppingBrief(question, 'NGN', hint).budget).toBeUndefined();
  }
  expect(
    shoppingBrief('Which phone under ₦300k with a good camera?', 'NGN', hint)
      .budget?.amount
  ).toBe(300000);
});
it.each([
  'at least 256GB',
  'at most 256GB',
  '256GB or more',
])('keeps %s unresolved rather than requiring exact storage', (option) => {
  const result = shoppingBrief(`iPhone 13 ${option}`, 'NGN');
  expect(result.options.storage).toEqual([]);
  expect(result.requiresOptionClarification).toBe(true);
});
it('retains both catalogue operands during an interpreter outage', () => {
  const question = 'Compare iPhone 12 and iPhone 13';
  expect(publicShoppingScope([user(question)])).toBe(true);
  expect(shoppingBrief(question, 'NGN')).toMatchObject({
    models: ['iphone 12', 'iphone 13'],
    action: 'compare',
  });
});

it('avoids treating an account complaint as a lookup when its product appears first', () => {
  expect(
    publicShoppingScope([user('iPhone 13. My bank charged me twice.')])
  ).toBe(false);
});
it('does not turn named accounts into catalogue comparisons on an unrelated recommendation hint', () => {
  const brief = shoppingBrief('Usernames: iphone13 or iphone14', 'NGN', {
    action: 'recommend',
    priority: null,
    subject: null,
  });
  expect(brief.models).toEqual([]);
});
it('keeps options from unrelated clauses out of the brief even when they include a category', () => {
  const advice = {
    action: 'recommend',
    priority: 'camera',
    subject: null,
  } as const;
  const brief = shoppingBrief(
    'Which phone should I buy? My recovery phrase is green phone blue silver gold.',
    'NGN',
    advice
  );
  expect(brief.options.colors).toEqual([]);
});
it('accepts a numeric ceiling only inside an explicit catalogue budget expression', () => {
  expect(shoppingBrief('Show me phones under 300000', 'NGN').budget).toEqual({
    currency: 'NGN',
    amount: 300000,
    exclusive: true,
  });
  expect(
    shoppingBrief('iPhone 13. My ID is 300000', 'NGN').budget
  ).toBeUndefined();
});
it('uses locally attached colour and capacity after intervening words', () => {
  expect(
    shoppingBrief('How much is the iPhone 13 in blue with 256GB?', 'NGN')
      .options
  ).toMatchObject({ colors: ['blue'], storage: [256] });
});
it('keeps a leading catalogue budget with the right product', () => {
  const brief = shoppingBrief('Under ₦300,000, show me the iPhone 13', 'NGN');
  expect(brief.budget).toEqual({
    amount: 300000,
    currency: 'NGN',
    exclusive: true,
  });
  expect(brief.models).toEqual(['iphone 13']);
});
it('uses independently attached comparison options on either side', () => {
  const brief = shoppingBrief(
    'Compare iPhone 13 in blue with iPhone 14 in red',
    'NGN'
  );
  expect(brief.selections).toMatchObject([
    { model: 'iphone 13', colors: ['blue'] },
    { model: 'iphone 14', colors: ['red'] },
  ]);
});
it('keeps the requested accessory distinct from the compatible phone', () => {
  expect(shoppingBrief('How much is an iPhone 13 case?', 'NGN')).toMatchObject({
    category: 'accessories',
    models: [],
  });
});
it('does not bind a leading account handle in a separate non-catalogue statement', () => {
  const brief = shoppingBrief(
    'iphone13 is my Instagram username. Which phone should I buy?',
    'NGN',
    { action: 'recommend', subject: null, priority: null }
  );
  expect(brief.models).toEqual([]);
});
it.each([
  'Galaxy S24 Ultra 16GB RAM',
  'Galaxy S24 Ultra 16GB RAM and 256GB storage',
])('uses the catalogue distinction between RAM and storage for %s', (content) => {
  const brief = shoppingBrief(content, 'NGN');
  expect(brief.options.storage).not.toContain(16);
});
it('keeps multi-word catalogue finishes intact', () => {
  const answer = shoppingBrief(
    'How much is the iPhone 15 Pro in Natural Titanium?',
    'NGN'
  );
  expect(answer.options.colors).toEqual(['natural titanium']);
});
it.each([
  'iPhone 15 with at least 90% battery health',
  'iPhone 15 factory sealed',
  'iPhone 15 grade A',
])('preserves unverifiable unit requirements for %s', (text) => {
  expect(shoppingBrief(text, 'NGN').requiresOptionClarification).toBe(true);
});

it.each([
  'How much is the iPhone 13 100GB?',
  'Compare iPhone 13 100GB with iPhone 14 256GB',
  'iPhone 13 in Frosted Coral',
])('keeps a rejected attached option unresolved for %s', (text) => {
  const brief = shoppingBrief(text, 'NGN', {
    action: 'price',
    subject: null,
    priority: null,
  });
  expect(brief.requiresOptionClarification).toBe(true);
  expect(brief.selections).toBeUndefined();
  expect(brief.options).toEqual({ storage: [], colors: [], conditions: [] });
});

it.each([
  ['brand new', 'new'],
  ['pre-owned', 'used'],
  ['second hand', 'used'],
  ['open box', 'open_box'],
])('keeps a connector-supported %s condition with its model', (condition, expected) => {
  const brief = shoppingBrief(`How much is a ${condition} iPhone 13?`, 'NGN', {
    action: 'price',
    priority: null,
    subject: null,
  });
  expect(brief.models).toEqual(['iphone 13']);
  expect(brief.options.conditions).toEqual([expected]);
});
it('binds an explicit spending reply to its open question and leaves unrelated money alone', () => {
  const state = {
    version: 1 as const,
    targets: [],
    budget: null,
    coaching: {
      priority: 'camera' as const,
      missingDecisionInput: 'budget' as const,
    },
  };
  expect(
    shoppingBrief('My budget is ₦400k', 'NGN', undefined, state).budget?.amount
  ).toBe(400000);
  for (const text of [
    'My rent is under ₦400k',
    'I paid under ₦400k for school',
    'I transferred 5000 for the phone yesterday.',
  ])
    expect(shoppingBrief(text, 'NGN', undefined, state).budget).toBeUndefined();
});

it('binds a price span independently of a Max model suffix', () => {
  const brief = shoppingBrief(
    'How much is the iPhone 13 Pro Max under ₦500,000?',
    'NGN',
    { action: 'price', subject: null, priority: null }
  );
  expect(brief.models).toEqual(['iphone 13 pro max']);
  expect(brief.budget).toMatchObject({ amount: 500000, exclusive: true });
});
it.each([
  ['Brand new please.', 'new'],
  ['Pre-owned please.', 'used'],
  ['Open box please.', 'open_box'],
])('attaches a standalone condition correction when coaching: %s', (text, condition) => {
  const prior = {
    version: 1 as const,
    budget: null,
    targets: [],
    coaching: {
      priority: 'camera' as const,
      missingDecisionInput: 'candidates' as const,
      requirements: { conditions: ['used' as const] },
    },
  };
  expect(
    shoppingBrief(text, 'NGN', undefined, prior).options.conditions
  ).toEqual([condition]);
});

it.each([
  ['Apple iPhone 13', 'iphone 13'],
  ['Apple iPhone SE 2022', 'iphone se 2022'],
  ['Google Pixel 8', 'pixel 8'],
  ['Samsung Galaxy S24', 'galaxy s24'],
])('resolves a qualified product name with its manufacturer %s', (product, model) => {
  expect(
    shoppingBrief(`How much is the ${product}?`, 'NGN', {
      action: 'price',
      priority: null,
      subject: null,
    }).models
  ).toEqual([model]);
});

it.each([
  'iPhone 14 vs the first one with 256GB or more?',
  'iPhone 14 vs the first one with 16GB RAM?',
  'iPhone 14 with 256GB or more vs the first one',
])('checks both sides of a comparison before accepting configuration evidence: %s', (text) => {
  const prior = {
    version: 1 as const,
    targets: ['iphone 12', 'iphone 13'].map((model) => ({
      model,
      storage: [128],
      conditions: [],
      colors: [],
    })),
    budget: null,
  };
  const brief = shoppingBrief(
    text,
    'NGN',
    { action: 'compare', subject: 'first', priority: null },
    prior
  );
  expect(brief.requiresOptionClarification).toBe(true);
});
it.each([
  'iPhone 13 vs iPhone 14 vs iPhone 15',
  'Compare iPhone 12, iPhone 13 and iPhone 14',
])('requires a shortlist instead of silently dropping a product in %s', (text) => {
  const brief = shoppingBrief(text, 'NGN', {
    action: 'compare',
    priority: null,
    subject: null,
  });
  expect(brief.requiresShortlist).toBe(true);
  expect(brief.models).toEqual([]);
});
