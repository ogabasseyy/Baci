import './run-phone-shopping-turn.test-support';
import { expect, it } from 'vitest';
import { phoneDecisionScope } from './phone-decision-scope';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';
import { phoneTurnFixture } from './run-phone-shopping-turn.test-support';

const { mock, options, plan, user } = phoneTurnFixture;

it('keeps an unplanned change of topic out of phone lookup', () => {
  expect(phoneDecisionScope('What’s new?', false, null, undefined).defer).toBe(
    true
  );
});
const cameraDiscussion = {
  admitted: true,
  plan: {
    ...plan,
    intent: 'lookup' as const,
    priority: 'camera' as const,
    technicalDiscussion: true,
  },
};
it('uses the grounded feature plan when the wording also sounds like a general topic', async () => {
  mock.research.mockResolvedValue({
    productName: 'iPhone 15',
    topic: 'camera specifications',
    source: 'https://support.apple.com/iphone',
    summary: 'Camera details confirmed.',
  });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user('What’s new in the iPhone 15 camera?')],
    decision: cameraDiscussion,
  });
  expect(mock.research).toHaveBeenCalled();
  expect(turn?.reply.text).toContain('Camera details confirmed.');
  expect(turn?.state?.targets[0].conditions).toEqual([]);
});
it.each([
  'What’s new in the iPhone 15 warranty?',
  'What’s new in the iPhone 15 case?',
  'What’s new in the iPhone 15 repair service?',
])('keeps unsupported scope outside technical reasoning for %s', async (content) => {
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user(content)],
    decision: cameraDiscussion,
  });
  expect(turn).toBeNull();
  expect(mock.research).not.toHaveBeenCalled();
});
it('accepts an indirect technical question only for the matching saved model', async () => {
  const decision = {
    ...cameraDiscussion,
    plan: {
      ...cameraDiscussion.plan,
      targets: [{ ...plan.targets[0], reference: 0 }],
    },
  };
  const followUp = (model: string) =>
    runPhoneShoppingTurn({
      ...options(),
      messages: [user('What’s new in its camera?')],
      decision,
      prior: {
        version: 1,
        budget: null,
        targets: [{ ...plan.targets[0], model }],
      },
    });
  expect(await followUp('iphone 14')).toBeNull();
  expect(mock.research).not.toHaveBeenCalled();
  await followUp('iphone 15');
  expect(mock.research).toHaveBeenCalled();
});
