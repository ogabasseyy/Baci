// @vitest-environment node
import { expect, it } from 'vitest';
import {
  draftBuildRef,
  experienceHeadSummary,
  latestDraftJob,
} from './experience-current-draft';

const id = '11111111-1111-4111-8111-111111111111';
it('only projects authoring references and rejects invalid entry paths and states', () => {
  const source = {
    entry: 'app.tsx',
    source_digest: 'a'.repeat(64),
    routes: [{ path: '/', view: 'home' }],
    files: [{ content: 'private' }],
  };
  const head = { artifact_id: id, version: 1, experience_artifacts: source };
  expect(
    experienceHeadSummary.parse(head).experience_artifacts
  ).not.toHaveProperty('files');
  expect(
    experienceHeadSummary.safeParse({
      ...head,
      experience_artifacts: { ...source, entry: '../app.tsx' },
    }).success
  ).toBe(false);
  expect(latestDraftJob.safeParse({ id, status: 'unknown' }).success).toBe(
    false
  );
  expect(draftBuildRef.safeParse({ id: 'untrusted' }).success).toBe(false);
});
