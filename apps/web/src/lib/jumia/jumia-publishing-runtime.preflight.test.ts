import { expect, it } from 'vitest';
import { createJumiaPublishingRuntime } from './jumia-publishing-runtime';
import { publishingFixture } from './jumia-publishing-runtime.test-fixtures';
import { scenario } from './run-jumia-protected-preflight.test-fixtures';

it.each([
  'accepted-proof',
  'page',
] as const)('executes protected %s but does not promote an acknowledgment to create authority', async (mode) => {
  const s = scenario(mode);
  const { ports } = publishingFixture();
  ports.protectedPreflight.mockImplementation(({ environment, signal, mode }) =>
    s.run(
      { ...s.input, environment, budget: { ...s.input.budget, signal } },
      { mode, send: s.send }
    )
  );
  ports.loadVerifiedPreflight.mockResolvedValue(null);
  const runtime = createJumiaPublishingRuntime(ports);
  expect(await runtime.preflight(mode, s.controller.signal)).toBe(
    mode === 'page' ? 'applied' : 'stamped'
  );
  expect(s.send).toHaveBeenCalledOnce();
  expect(ports.loadVerifiedPreflight).not.toHaveBeenCalled();
  expect(await runtime.publish(s.controller.signal)).toBe('held');
  expect(ports.acquireR4).not.toHaveBeenCalled();
});

it('does not let a refused scheduler preflight fall through to dispatch', async () => {
  const s = scenario();
  s.input.headers.delete('authorization');
  const { ports } = publishingFixture();
  ports.protectedPreflight.mockImplementation(() => s.run(s.input, s.local));
  expect(
    await createJumiaPublishingRuntime(ports).preflight(
      'accepted-proof',
      s.controller.signal
    )
  ).toBe('held');
  expect(s.send).not.toHaveBeenCalled();
  expect(ports.acquireR4).not.toHaveBeenCalled();
});
