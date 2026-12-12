import { expect, it, vi } from 'vitest';
import { getExperienceOwnerRuntime } from './owner-runtime';
import { installPilotExperienceOwnerRuntime } from './pilot-owner-runtime';

it('shares the pilot owner across bundles and rejects duplicate installation', () => {
  const owner = { createPreviewLaunch: vi.fn() };
  const remove = installPilotExperienceOwnerRuntime(owner);
  try {
    expect(getExperienceOwnerRuntime()).toBe(owner);
    expect(() => installPilotExperienceOwnerRuntime(owner)).toThrow(
      'Experience runtime already installed'
    );
  } finally {
    remove();
  }
  expect(getExperienceOwnerRuntime()).toBeUndefined();
});
