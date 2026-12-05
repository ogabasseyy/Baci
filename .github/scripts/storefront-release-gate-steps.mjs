// Step-level rules of the storefront release gate. Each one reads a single job
// block, so a guard moved into another job (which would no longer hold back
// the job that ships) fails the gate.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import YAML from 'yaml';
import { readJob, readJobIds, readStep, readStepNames } from './storefront-release-gate-workflows.mjs';

export const OTA_GUARD_STEP = 'Refuse sources held by the storefront release gate';
export const OTA_ROLLBACK_GUARD_STEP = 'Refuse rollback target held by the storefront release gate';
const OTA_ROLLBACK_STEP = 'Rollback OTA update on ota.ogabassey.com and smoke-check manifest';
const OTA_SELECTION_STEP = 'Validate and select reviewed source';
export const RELEASE_GUARD_STEP = 'Refuse release sources that are not on main';
const CHECKOUT_STEP = 'Checkout';
export const CI_GATE_STEP = 'Test storefront release gate';
const CONDITION = /^\s*["']?(?:if|continue-on-error)["']?\s*:/m;

// The refusal logic the OTA guard must keep, as exact script lines in order:
// the SHA format check, the commit existence check, the marker lookup in the
// source tree and the non-empty exit, each followed by an `exit 1`.
function otaRefusalLines(marker) {
  return [
    'set -euo pipefail',
    'if ! [[ "$SOURCE_SHA" =~ ^[0-9a-f]{40}$ ]]; then',
    'if ! git cat-file -e "${SOURCE_SHA}^{commit}" 2>/dev/null; then',
    `held="$(git ls-tree --full-tree --name-only "$SOURCE_SHA" -- ${marker})"`,
    'if [[ -n "$held" ]]; then',
  ];
}

/** The script's lines without blanks and comments. */
function codeLines(run) {
  return (run ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

/**
 * True when the `if` at `at` is a refusal: only echo lines, then `exit 1`, then
 * its own `fi`, so the exit sits inside the block and nothing else can run there.
 */
function refusesInBlock(lines, at) {
  let index = at + 1;
  while (lines[index]?.startsWith('echo ')) index += 1;
  return lines[index] === 'exit 1' && lines[index + 1] === 'fi';
}

/** True when the guard script keeps its refusal constructs in order, outside comments, and cannot swallow a failure. */
function keepsOtaRefusal(run, marker) {
  const lines = codeLines(run);
  let from = 0;
  for (const required of otaRefusalLines(marker)) {
    const at = lines.indexOf(required, from);
    if (at === -1) return false;
    // Each `if` is a refusal block that exits inside itself (the first line is `set`, the lookup an assignment).
    if (required.startsWith('if ') && !refusesInBlock(lines, at)) return false;
    from = at + 1;
  }
  const reassigned = lines.filter((line) => /^held=/.test(line)).length;
  return reassigned === 1 && !lines.some((line) => /\bset\s+\+e\b|\|\|\s*true\b/.test(line));
}

/** The iOS OTA export must refuse sources that carry `marker` before it selects one. */
export function otaGuardFailures(workflow, text, marker, jobId = 'export') {
  const job = readJob(text, jobId) ?? '';
  const names = readStepNames(job);
  const guardAt = names.indexOf(OTA_GUARD_STEP);
  const selectionAt = names.indexOf(OTA_SELECTION_STEP);
  // Counting unnamed steps too: nothing but the checkout may run before the guard.
  if (guardAt !== 1 || selectionAt === -1 || guardAt > selectionAt) {
    return [`${workflow} must run the "${OTA_GUARD_STEP}" step right after its checkout and before "${OTA_SELECTION_STEP}" in its ${jobId} job`];
  }
  // Step zero must be the checkout itself, or work could run before the guard and not be undone by it.
  const first = job.split(/^ {6}- /m)[1] ?? '';
  if (!/^\s*uses:\s*actions\/checkout@/m.test(first)) {
    return [`${workflow} must start its ${jobId} job with an actions/checkout step: nothing may run before the guard`];
  }
  const guard = readStep(job, OTA_GUARD_STEP);
  const failures = [];
  if (!keepsOtaRefusal(guard.run, marker)) {
    failures.push(`${workflow} "${OTA_GUARD_STEP}" must refuse sources that carry ${marker}`);
  }
  if (!/^\s*SOURCE_SHA: \$\{\{ inputs\.source_sha \}\}\s*$/m.test(guard.text)) {
    failures.push(`${workflow} "${OTA_GUARD_STEP}" must check SOURCE_SHA from inputs.source_sha`);
  }
  if (CONDITION.test(guard.text)) {
    failures.push(`${workflow} "${OTA_GUARD_STEP}" must run unconditionally and fail the export`);
  }
  return failures;
}

/** OTA update-target rollbacks must refuse updates whose sourceSha carries `marker`. */
export function otaRollbackGuardFailures(workflow, text, marker, jobId = 'publish') {
  const job = readJob(text, jobId) ?? '';
  const names = readStepNames(job);
  const guardAt = names.indexOf(OTA_ROLLBACK_GUARD_STEP);
  const rollbackAt = names.indexOf(OTA_ROLLBACK_STEP);
  if (guardAt === -1 || rollbackAt === -1 || guardAt > rollbackAt) {
    return [`${workflow} must run "${OTA_ROLLBACK_GUARD_STEP}" before "${OTA_ROLLBACK_STEP}" in its ${jobId} job`];
  }
  const guard = readStep(job, OTA_ROLLBACK_GUARD_STEP);
  const failures = [];
  if (CONDITION.test(guard.text)) {
    failures.push(`${workflow} "${OTA_ROLLBACK_GUARD_STEP}" must run unconditionally and fail gated rollbacks`);
  }
  const lines = codeLines(guard.run);
  const requiredInOrder = [
    'set -euo pipefail',
    'if ! git cat-file -e "${source_sha}^{commit}" 2>/dev/null; then',
    `held_target="$(git ls-tree --full-tree --name-only "$source_sha" -- ${marker})"`,
    'if [[ -n "$held_target" ]]; then',
  ];
  let from = 0;
  let validRefusal = true;
  for (const required of requiredInOrder) {
    const at = lines.indexOf(required, from);
    if (at === -1 || (required.startsWith('if ') && !refusesInBlock(lines, at))) {
      validRefusal = false;
      break;
    }
    from = at + 1;
  }
  const reassigned = lines.filter((line) => /^held_target=/.test(line)).length;
  if (!validRefusal || reassigned !== 1 || lines.some((line) => /\bset\s+\+e\b|\|\|\s*true\b/.test(line))) {
    failures.push(`${workflow} "${OTA_ROLLBACK_GUARD_STEP}" must refuse rollback targets that carry ${marker}`);
  }
  return failures;
}

const RELEASE_REFUSAL_IF = 'if ! git merge-base --is-ancestor "$RELEASE_SHA" refs/remotes/origin/main; then';

/**
 * True when the guard script is exactly `set -euo pipefail`, the ancestry test
 * as an `if !` that echoes and exits 1 inside its own block, and nothing else:
 * no earlier command can rewrite main, and no later one can undo the refusal.
 */
function keepsReleaseRefusal(run) {
  const lines = codeLines(run);
  return lines[0] === 'set -euo pipefail' && lines[1] === RELEASE_REFUSAL_IF && refusesInBlock(lines, 1) && lines.length === lines.indexOf('fi') + 1;
}

const SANTA_VALIDATOR = 'validate-santa-ota-only';
const HOLIDAY_VALIDATOR = 'validate-santa-holiday-native-hold';
const HOLIDAY_VALIDATOR_WORKFLOW = '.github/workflows/santa-holiday-native-hold.yml';
const HOLIDAY_VALIDATOR_SHA256 = 'bc4c794e0e2a8434e674f2909a01037008d867f7b8f94f6aa0e5d97d7217419b';
const HOLIDAY_CALL_CONDITION_SHA256 = '9118fec53c1f6913cef4bd2c6fd8eed711db23b86c8aca025d036a8a181984e1';
const SANTA_CLASSIFIER_SHA256 = '2b354fdc885f8581ab7bfd9f0dce035150c88bf10881c605dcc5862c995943b9';
const SANTA_VALIDATOR_WORKFLOWS = new Map([
  ['.github/workflows/ios-storefront-release.yml', 'build-and-submit'],
  ['.github/workflows/android-storefront-release.yml', 'build-and-deploy'],
]);

const sha256 = (source) => createHash('sha256').update(source).digest('hex');
const readReleaseFile = (file) => readFileSync(new URL(`../../${file}`, import.meta.url));

function permitsSantaValidators(workflow, text, jobId, jobs, readFile) {
  if (SANTA_VALIDATOR_WORKFLOWS.get(workflow) !== jobId) return false;

  try {
    const parsedJobs = YAML.parse(text).jobs;
    const otherJobs = jobs.filter((id) => id !== HOLIDAY_VALIDATOR);
    if (jobs.includes(HOLIDAY_VALIDATOR)) {
      const { if: condition, ...call } = parsedJobs[HOLIDAY_VALIDATOR];
      if (typeof condition !== 'string' || sha256(condition) !== HOLIDAY_CALL_CONDITION_SHA256 || !isDeepStrictEqual(call, {
        uses: `./${HOLIDAY_VALIDATOR_WORKFLOW}`,
        permissions: { contents: 'read', 'pull-requests': 'read' },
      })) return false;
      // Local reusable workflows run from the caller's commit, so check their
      // complete bytes in this checkout rather than trusting the uses path.
      const reusable = readFile(HOLIDAY_VALIDATOR_WORKFLOW);
      if (reusable === undefined || sha256(reusable) !== HOLIDAY_VALIDATOR_SHA256) return false;
    }
    if (otherJobs.length === 1) return otherJobs[0] === jobId;
    if (otherJobs.length !== 2 || !otherJobs.includes(SANTA_VALIDATOR)) return false;

    const { if: condition, ...validator } = parsedJobs[SANTA_VALIDATOR];
    const [{ run }] = validator.steps;
    // Pin the one approved API read and reject any extra executable step or credential.
    return typeof condition === 'string' && typeof run === 'string' &&
      sha256(run) === SANTA_CLASSIFIER_SHA256 &&
      isDeepStrictEqual(validator, {
      name: 'Classify the Santa OTA-only push',
      'runs-on': 'ubuntu-24.04',
      permissions: { 'pull-requests': 'read' },
      'timeout-minutes': 2,
      outputs: { skip: '${{ steps.classify.outputs.skip }}' },
      steps: [{
        name: 'Match the merged Santa pull request',
        id: 'classify',
        shell: 'bash',
        env: {
          GH_TOKEN: '${{ github.token }}',
          SANTA_OTA_ONLY_APPROVAL: '${{ vars.STOREFRONT_OTA_ONLY_APPROVAL }}',
          PUSH_BEFORE: '${{ github.event.before }}',
          PUSH_AFTER: '${{ github.event.after }}',
          PUSH_HEAD: '${{ github.event.head_commit.id }}',
          PUSH_FIRST_COMMIT: '${{ github.event.commits[0].id }}',
          PUSH_HAS_SECOND_COMMIT: '${{ github.event.commits[1] != null }}',
        },
        run,
      }],
    });
  } catch {
    return false;
  }
}

/**
 * A store release must refuse a commit that is not on main before it does
 * anything else, so a tag or a manual run can never ship unmerged code.
 */
export function releaseGuardFailures(workflow, text, jobId, readFile = readReleaseFile) {
  const job = readJob(text, jobId);
  if (job === undefined) return [`${workflow} has no ${jobId} job`];
  const jobs = readJobIds(text);
  if (jobs.length !== 1 && !permitsSantaValidators(workflow, text, jobId, jobs, readFile)) {
    return [`${workflow} must keep ${jobId} as its only job: the on-main guard covers a single job`];
  }
  const names = readStepNames(job);
  if (names[0] !== CHECKOUT_STEP || names[1] !== RELEASE_GUARD_STEP) {
    return [`${workflow} must run "${RELEASE_GUARD_STEP}" right after "${CHECKOUT_STEP}" in its ${jobId} job`];
  }
  const failures = [];
  if (!/^\s*fetch-depth:\s*0\s*$/m.test(readStep(job, CHECKOUT_STEP).text)) {
    failures.push(
      `${workflow} "${CHECKOUT_STEP}" in its ${jobId} job must fetch full history (fetch-depth: 0) so the guard can see main`
    );
  }
  const guard = readStep(job, RELEASE_GUARD_STEP);
  const fromGithubSha = /^\s*RELEASE_SHA: \$\{\{ github\.sha \}\}\s*$/m.test(guard.text);
  if (!fromGithubSha || !keepsReleaseRefusal(guard.run)) {
    failures.push(
      `${workflow} "${RELEASE_GUARD_STEP}" must refuse a RELEASE_SHA from github.sha that is not on refs/remotes/origin/main`
    );
  }
  if (CONDITION.test(guard.text)) {
    failures.push(`${workflow} "${RELEASE_GUARD_STEP}" must run unconditionally and fail the release`);
  }
  return failures;
}

/** CI must run every gate test, unconditionally, in its unfiltered changes job. */
export function ciGateFailures(workflow, text, gateTests) {
  const job = readJob(text, 'changes');
  if (job === undefined) return [`${workflow} has no changes job`];
  if (/^    (?:if|continue-on-error)\s*:/m.test(job)) return [`${workflow} changes job must run unconditionally`];
  const step = readStep(job, CI_GATE_STEP);
  if (step === undefined) return [`${workflow} must run the "${CI_GATE_STEP}" step in its changes job`];
  if (CONDITION.test(step.text)) return [`${workflow} "${CI_GATE_STEP}" must run unconditionally in its changes job`];
  const command = step.text.match(/^\s*run:\s*(node --test .*)$/m)?.[1] ?? '';
  if (/\|\||[;&|]|\bset\s+\+e\b/.test(command.slice('node --test '.length))) {
    return [`${workflow} "${CI_GATE_STEP}" must run node --test alone so a failing test fails the step`];
  }
  const listed = new Set(command.split(/\s+/));
  return gateTests
    .filter((file) => !listed.has(file))
    .map((file) => `${workflow} "${CI_GATE_STEP}" must run node --test with ${file}`);
}

// Secrets that are not store credentials: the token every job has and the
// public client configuration the OTA export bundles into the app.
const NON_STORE_SECRET = /^(?:GITHUB_TOKEN|(?:EXPO|NEXT)_PUBLIC_\w+)$/;

/** The store-credential secrets (anything beyond the public client config) a workflow reads. */
export function storeSecretsUsed(text) {
  const names = [...text.matchAll(/\bsecrets(?:\.(\w+)|\[\s*['"](\w+)['"]\s*\])/g)].map((match) => match[1] ?? match[2]);
  return [...new Set(names)].filter((name) => !NON_STORE_SECRET.test(name));
}
