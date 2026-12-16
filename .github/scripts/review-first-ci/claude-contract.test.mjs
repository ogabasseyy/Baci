import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import YAML from 'yaml';
import { read } from './workflow-contract-support.mjs';

test('one Claude workflow handles explicit commands with separate permissions', () => {
  const workflow = YAML.parse(read('claude.yml'));
  assert.deepEqual(Object.keys(workflow.on).sort(), ['issue_comment', 'issues']);
  assert.deepEqual(workflow.on.issue_comment.types, ['created']);
  assert.match(workflow.jobs.claude.if, /@claude/);
  assert.equal(workflow.jobs.claude.permissions.contents, 'write');
  const review = workflow.jobs['claude-review'];
  assert.match(review.if, /github.event_name == 'issue_comment'/);
  assert.match(review.if, /issue.pull_request/);
  assert.match(review.steps[0].run, /== '\/claude review'/);
  assert.equal(review.permissions.contents, 'read');
  const prompt = review.steps.find(step => step.id === 'claude-review').with.prompt;
  assert.match(prompt, /including draft PRs and repeat requests/);
  assert.match(prompt, /earlier Claude comment/);
  assert.equal(existsSync(new URL('../../workflows/claude-code-review.yml', import.meta.url)), false);
});
