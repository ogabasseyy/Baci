// @vitest-environment node
import { expect, it } from 'vitest';
import { getExperienceExecutionOrigin } from './execution-origin-runtime';
import { installProductionExperiencePilotPreview } from './install-production-experience-pilot-preview';
import { getExperienceOwnerRuntime } from './owner-runtime';
import { installPilotExperienceOwnerRuntime } from './pilot-owner-runtime';

const executionOrigin = 'https://baci-builder-output.ogabassey-ai.workers.dev';
const owner = { createPreviewLaunch: async () => ({}) };
const pilot = {
  owner,
  executionOrigin,
};

it('installs and removes the pilot owner and execution origin together', () => {
  const uninstall = installProductionExperiencePilotPreview(pilot);
  try {
    expect(getExperienceOwnerRuntime()).toBe(owner);
    expect(getExperienceExecutionOrigin()).toBe(executionOrigin);
  } finally {
    uninstall();
  }
  expect(getExperienceOwnerRuntime()).toBeUndefined();
  expect(getExperienceExecutionOrigin()).toBeUndefined();
});

it('removes the execution origin if owner installation fails', () => {
  const removeOwner = installPilotExperienceOwnerRuntime(owner);
  try {
    expect(() => installProductionExperiencePilotPreview(pilot)).toThrow(
      'Experience runtime already installed'
    );
    expect(getExperienceExecutionOrigin()).toBeUndefined();
    expect(getExperienceOwnerRuntime()).toBe(owner);
  } finally {
    removeOwner();
  }
});
