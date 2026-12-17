import { expect, it } from 'vitest';
import { resolveShoppingAction } from './resolve-shopping-action';
import { unitHealthReply } from './unit-health-reply';

const phone = {
  model: 'iphone 11',
  conditions: ['used' as const],
  colors: [],
  storage: [],
};
const state = { version: 1 as const, targets: [phone], budget: null };
it('limits a typical used iPhone range to its merchant and never guarantees a unit', () => {
  const action = resolveShoppingAction(
    {
      intent: 'lookup',
      priority: null,
      unitHealth: 'requirement',
      targets: [{ ...phone, anchor: 'saved', reference: 0 }],
      budget: null,
    },
    'Battery health?',
    'NGN',
    state
  );
  if (!action) throw Error('expected a health request');
  const response = unitHealthReply('ogabassey', action, state);
  expect(response.reply.text).toContain('85% to 95%');
  expect(response.reply.text).toContain('can’t confirm');
  expect(unitHealthReply('other', action, state).reply.text).not.toContain(
    '85%'
  );
});
