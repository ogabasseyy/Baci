import { expect, it } from 'vitest';
import { shoppingPlannerContract } from './shopping-planner-contract';

const { restrictedProvider, recoverySchema } = shoppingPlannerContract;
it('allows a catalogue clarification while excluding private and seasonal operations', () => {
  const clarify = {
    intent: 'clarify',
    targets: [],
    budget: null,
    priority: null,
  };
  expect(recoverySchema.safeParse(clarify).success).toBe(true);
  for (const extension of [
    { intent: 'handoff' },
    { intent: 'offer' },
    { santaLetter: 'wish' },
    { paymentQuestion: 'wallet_activity' },
    { journey: {} },
  ]) {
    expect(recoverySchema.safeParse({ ...clarify, ...extension }).success).toBe(
      false
    );
  }
});
it('reserves the seasonal output contract for the full planner', () => {
  expect(shoppingPlannerContract.seasonalSystem).toContain('santaLetter');
  expect(shoppingPlannerContract.recoverySystem).not.toContain('santaLetter');
  expect(restrictedProvider('qwen:model')).toBe(true);
  expect(restrictedProvider('google:model')).toBe(true);
  expect(restrictedProvider('openai:model')).toBe(false);
});
