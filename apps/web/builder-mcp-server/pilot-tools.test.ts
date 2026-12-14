// @vitest-environment node
import { expect, it } from 'vitest';
import { builderToolPolicy } from '../src/lib/builder-connector/tool-policy';
import { experienceToolPolicy } from '../src/lib/experience/tool-policy';
import { pilotBuilderTools } from './pilot-builder-tools';
import { pilotExperienceTools } from './pilot-experience-tools';

it('limits the pilot to existing-store discovery and private authoring, build, and preview tools', () => {
  expect(pilotBuilderTools).toEqual(['list_storefronts']);
  expect(pilotExperienceTools).toEqual([
    'get_experience_capabilities',
    'read_experience',
    'edit_experience',
    'begin_experience_upload',
    'write_experience_chunk',
    'finalize_experience_upload',
    'build_experience',
    'get_experience_operation',
    'read_experience_performance',
    'finalize_experience_build',
    'preview_experience',
    'read_experience_evidence',
  ]);
});

it('requires OAuth read or private write scopes and assigns no publication scope', () => {
  const policies = [
    ...pilotBuilderTools.map((tool) => builderToolPolicy[tool]),
    ...pilotExperienceTools.map((tool) => experienceToolPolicy[tool]),
  ];
  for (const policy of policies) {
    expect(policy.securitySchemes).toEqual([
      {
        type: 'oauth2',
        scopes:
          policy.annotations.readOnlyHint &&
          policy !== experienceToolPolicy.read_experience
            ? ['storefront.read']
            : ['storefront.read', 'storefront.write'],
      },
    ]);
    expect(policy.annotations.destructiveHint).toBe(
      policy === experienceToolPolicy.edit_experience
    );
    expect(policy.annotations.openWorldHint).toBe(false);
  }
});
