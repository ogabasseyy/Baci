import { expect, it } from 'vitest';
import { ask } from './feature-decision.test-support';

it('leads with a grounded pick on a feature tie and remembers the real offer', async () => {
  const reply = await ask('recommend', null);
  expect(reply?.text).toMatch(/^I’d pick .*iPhone 12.*128 GB.*₦320,000/);
  expect(reply?.text).toContain('₦79,000');
  expect(reply?.suggestion).toMatchObject({ index: 1, gb: 128 });
  expect(reply?.events[0].products).toHaveLength(2);
  expect(reply?.verifiedSources).toHaveLength(2);
});
it('respects a verified advantage and does not invent one on research failure', async () => {
  expect((await ask('recommend', 0))?.suggestion?.index).toBe(0);
  const other = await ask('recommend', null, 'USD', false);
  expect(other?.text).toMatch(/^I’d pick .*iPhone 13.*310/);
  expect(other?.text).toContain('couldn’t verify');
  expect(other?.text).not.toContain('₦');
});
it('answers an expert comparison without a purchase pitch or stock dump', async () => {
  const reply = await ask('compare', 1);
  expect(reply?.text).toContain('Optical stabilisation');
  expect(reply?.text).not.toMatch(/I’d pick|I’d choose|In stock|₦/);
  expect(reply?.suggestion).toBeUndefined();
});
it('keeps failed expert research out of the catalogue and explains the limit', async () => {
  const reply = await ask('compare', null, 'NGN', false);
  expect(reply?.text).toContain('couldn’t verify');
  expect(reply?.text).not.toMatch(/₦|In stock/);
});
it('explains how the fallback fits the workload when feature evidence is missing', async () => {
  const reply = await ask('recommend', null, 'NGN', false);
  expect(reply?.text).toContain('photos');
});
it('discards reasoning about a configuration the store cannot supply', async () => {
  const explanation = 'The larger capacity makes the difference.';
  const reply = await ask('recommend', {
    choice: 1,
    preferred: 0,
    tiers: [128, 512],
    explanation,
  });
  expect(reply?.text).not.toContain(explanation);
  expect(reply?.text).not.toContain('512');
  expect(reply?.suggestion?.gb).toBe(128);
});
it('keeps an eligible feature winner without inventing a storage or price requirement', async () => {
  const reply = await ask(
    'recommend',
    {
      choice: 0,
      preferred: 0,
      tiers: [64, 128],
      explanation: 'Better stabilisation for family photos.',
    },
    'NGN',
    true,
    64
  );
  expect(reply?.suggestion).toMatchObject({ index: 0, gb: 64 });
  expect(reply?.text).toContain('Better stabilisation');
});
it('explains the previous in-stock offer instead of silently switching to a cheaper rival', async () => {
  const reply = await ask(
    'recommend',
    { choice: 1, preferred: 1, tiers: [128, 128], explanation: 'Switch now.' },
    'NGN',
    true,
    128,
    true
  );
  expect(reply?.suggestion).toMatchObject({ index: 0, gb: 128 });
  expect(reply?.text).not.toContain('Switch now.');
  expect(reply?.text).toContain('photos');
});
it('uses practical reasoning for a buying decision without manufacturer results', async () => {
  const explanation =
    'For moving subjects, try a short exposure in good light. I would keep the difference for lighting.';
  const reply = await ask(
    'recommend',
    { choice: 1, preferred: 0, tiers: [128, 128], explanation },
    'NGN',
    false
  );
  expect(reply?.text).toContain(explanation);
  expect(reply?.verifiedSources).toEqual([]);
  expect(reply?.suggestion).toMatchObject({ index: 1, gb: 128 });
});
it('answers technical questions using general principles when both searches fail', async () => {
  const explanation =
    'Stabilisation limits hand shake. Freezing a moving child needs a fast shutter.';
  const reply = await ask(
    'compare',
    { preferred: null, explanation },
    'NGN',
    false
  );
  expect(reply?.text).toContain(explanation);
  expect(reply?.text).toBe(explanation);
  expect(reply?.text).not.toMatch(/₦|In stock|https/);
});
it('retains useful neutral reasoning about a verified pair even without a technical winner', async () => {
  const explanation =
    'Try the same clip on both displays to check for uneven brightness.';
  const reply = await ask(
    'recommend',
    { preferred: null, choice: null, tiers: [128, 128], explanation },
    'NGN',
    false
  );
  expect(reply?.text).toContain(explanation);
  expect(reply?.suggestion?.index).toBe(1);
});
it.each([
  'recommend',
  'compare',
] as const)('keeps practical reasoning if synthesis also fails in %s mode', async (mode) => {
  const advice =
    'Test moving subjects in dim light because a still portrait can hide motion blur.';
  const reply = await ask(mode, null, 'NGN', false, 128, false, advice);
  expect(reply?.text).toContain(advice);
  expect(reply?.text).not.toContain('everyday apps');
  expect(reply?.verifiedSources).toEqual([]);
});
it('recommends an eligible capacity for one model on a feature question', async () => {
  const reply = await ask(
    'recommend',
    {
      choice: 0,
      preferred: null,
      tiers: [128, null],
      explanation: 'Leave room for photos from long trips.',
    },
    'NGN',
    true,
    128,
    false,
    undefined,
    true
  );
  expect(reply?.suggestion).toMatchObject({ index: 0, gb: 128 });
  expect(reply?.text).toContain('long trips');
});

it('keeps useful reasoning alongside stock for a factual feature comparison without research', async () => {
  const explanation =
    'Compare the same moving subject in dim lighting to judge blur.';
  const reply = await ask(
    'compare',
    { preferred: null, explanation },
    'NGN',
    false,
    128,
    false,
    undefined,
    false,
    false
  );
  expect(reply?.text).toContain(explanation);
  expect(reply?.text).toContain('₦');
  expect(reply?.suggestion).toBeUndefined();
});

it.each([false, true])('stable pick with evidence %s', async (available) => {
  const advice = 'Try a moving subject indoors.';
  const args = [available, 64, false, advice, false, false, 0] as const;
  const reply = await ask('recommend', 1, 'NGN', ...args);
  expect(reply?.suggestion).toMatchObject({ index: 0, gb: 64 });
  expect(reply?.text).toContain(advice);
});
it('honours the plan when advice is filtered', async () => {
  const args = [true, 128, false, undefined, false, false, 0] as const;
  expect((await ask('recommend', 1, 'NGN', ...args))?.suggestion?.index).toBe(
    0
  );
});
it('delivers verified technical explanations without asking another model to repeat them', async () => {
  const advice =
    'A steady hand reduces shake but cannot freeze a moving subject.';
  const other = { preferred: null, explanation: 'Redundant answer.' };
  const reply = await ask('compare', other, 'NGN', true, 128, false, advice);
  expect(reply?.text).toContain(advice);
  expect(reply?.text).toContain('Optical stabilisation.');
  expect(reply?.verifiedSources).toHaveLength(2);
});
it('answers the difference between two verified summaries even with general planner advice', async () => {
  const explanation =
    'Both use stabilization. Only the first summary specifies how the sensor moves, so the evidence cannot establish a difference in motion blur.';
  const reply = await ask(
    'compare',
    { preferred: null, explanation },
    'NGN',
    true,
    128,
    false,
    'Steady hands can reduce shake.',
    false,
    true,
    undefined,
    ['Sensor-shift stabilization.', 'Optical stabilization.']
  );
  expect(reply?.text).toContain(explanation);
  expect(reply?.verifiedSources).toHaveLength(2);
  expect(reply?.text).not.toContain('In stock');
});
