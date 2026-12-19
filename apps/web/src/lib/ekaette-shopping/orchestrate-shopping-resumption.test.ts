import { expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { mock, options, user, orchestrateShoppingTurn, prior } =
  shoppingTurnFixture;

it('does not suspend an older selection after a failed SKU change', async () => {
  const { shoppingProvider } = await import('./shopping-provider');
  const focus = vi
    .spyOn(await import('./resolve-focused-phone'), 'resolveFocusedPhone')
    .mockResolvedValueOnce(null);
  try {
    mock.plan.mockResolvedValueOnce({
      intent: 'clarify',
      targets: [],
      priority: null,
      budget: null,
      needsBudget: true,
      missingDecisionInput: 'budget',
    });
    const result = await shoppingProvider.run(() => {
      shoppingProvider.setAdvice({
        action: 'stock',
        priority: null,
        subject: 'first',
      });
      return orchestrateShoppingTurn({
        ...options(),
        prior,
        messages: [
          { role: 'assistant', content: 'Your new selection' },
          user('Is it available under USD 500?'),
        ],
      });
    });
    expect(focus).toHaveBeenCalled();
    expect(result?.reply.text).toMatch(/verify the selected option/i);
    expect(result?.checkpoint).toBeUndefined();
    expect(result?.state?.coaching?.pendingLookup).toBeUndefined();
  } finally {
    focus.mockRestore();
  }
});
it.each([
  'allowed',
  'blocked',
])('restores the decision goal and checks current research admission (%s) after currency correction', async (verdict) => {
  const { shoppingProvider } = await import('./shopping-provider');
  const action = vi.spyOn(
    await import('./execute-shopping-action'),
    'executeShoppingAction'
  );
  const goal = { use: 'photo_library', preferredGB: 256 };
  try {
    mock.plan.mockResolvedValueOnce({
      intent: 'clarify',
      targets: [],
      priority: 'camera',
      researchFocus: 'video',
      buyingGoal: goal,
      budget: null,
      needsBudget: true,
      missingDecisionInput: 'budget',
    });
    const first = await shoppingProvider.run(() => {
      shoppingProvider.setAdvice({
        action: 'recommend',
        priority: 'camera',
        subject: null,
      });
      return orchestrateShoppingTurn({
        ...options(),
        messages: [user('iPhone 15 or iPhone 14 under USD 500')],
      });
    });
    expect(first?.state?.coaching?.pendingLookup).toBe('recommend');
    if (!first?.checkpoint) throw Error('No receipt');
    mock.admit.mockClear().mockResolvedValue(verdict);
    await orchestrateShoppingTurn({
      ...options(),
      checkpoint: first.checkpoint,
      messages: [
        { role: 'assistant', content: first.reply.text },
        user('500000'),
      ],
    });
    expect(mock.admit).toHaveBeenCalledTimes(2);
    expect(action).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        intent: 'recommend',
        priority: 'camera',
        researchFocus: 'video',
        buyingGoal: goal,
      }),
      verdict === 'allowed'
    );
    expect(mock.plan).toHaveBeenCalledTimes(1);
  } finally {
    action.mockRestore();
  }
});
