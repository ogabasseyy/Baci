# Muse Code PR reviewer (advisory only, never blocks merges)

Runs automatically on every same-repo pull request. It collects the PR diff,
runs `muse exec` headless with the repo checked out, and posts the result as
a PR review comment. Workflow: `.github/workflows/muse-code-review.yml`.

## Billing

Whatever credential is stored in the META_API_KEY secret. That can be the
subscription-linked key from `muse login` onboarding (flat monthly rate,
subject to plan prompt limits) or a pay-as-you-go Meta Model API key. The
workflow cannot tell the difference; verify billing on dev.meta.ai.

## Key hygiene

The agent holds this key with web tools on (see `run.sh` in
`.github/scripts/muse-review/`):

- minimum scope: a key that can only run model prompts, nothing else.
- rotation trigger: rotate immediately if any posted review looks tampered
  with, exfiltrated, or off-mission; treat odd output as compromise.
- spending cap: set plan/prompt limits or spend alerts on dev.meta.ai so one
  malicious same-repo PR cannot silently burn quota.

## Recency

Web tools are ON for targeted verification when a finding specifically
depends on an external framework, library, or API version/deprecation
that the model is unsure about (avoiding routine web searches on every
PR to keep token and step usage bounded). Version-sensitive claims still
require official doc citations. A redaction step scrubs common secret
patterns from the review body before posting (defense in depth, since
web access widens prompt-injection exfil options).

Model selection defaults to the Muse CLI default. Setting the optional
repo variable MUSE_MODEL overrides it (run.sh passes `--model` when set).
Either way the Actions log records the effective model IDs from the run's
token-usage events. The temporary session export used for model extraction
is redacted and deleted afterwards; the review does not upload or print its
contents. If no model ID is present, the log says the exact model is
unavailable.

## Quota safety

Subscription plans cap prompts per rolling window, so this workflow stays
cheap and advisory:

- concurrency cancel-in-progress: only the latest push per PR is reviewed
- bounded prompt (diff + repo guidance; the agent reads full files itself)
- --max-model-steps cap + job timeout
- never fails the build and never posts a commit status gate, EXCEPT the
  trusted-scripts resolver: a missing default-branch scripts checkout exits
  1 (fail closed) rather than silently running PR-controlled scripts with
  tokens. This workflow must stay out of required branch-protection checks
  so that red X degrades the advisory review without blocking merges.

Forks skipped by the job `if` (head repo check) — load-bearing under
pull_request_target, which WOULD expose secrets to forks otherwise.

## Updating reviewed action pins

Dependabot excludes only `.github/workflows/muse-code-review.yml`; other
workflows continue receiving automated action updates. Its two checkout pins
are trust anchors for the privileged reviewer and must be updated manually.
Review the new action revision, then update both workflow pins,
`.github/scripts/semgrep_sarif_pins.py`, and the filter/hardening mutation
fixtures together. Run the SARIF filter suite and all four hardening shards
before merging. Keep the audit fail-closed; a dependency bump alone does not
authorize changing the reviewed allowlist.

## Layout

The workflow file only orchestrates steps; every shell program lives in
`.github/scripts/muse-review/` (each file under 300 lines per repo rules):

- lib.sh: shared pure helpers (redact, truncate, dedupe, neutralize)
- collect.sh: PR metadata, changed files, manifest, inter-phase vars
- diff.sh: unified diff + removed-lines supplement
- guidance.sh: repo guidance (trusted base first, head labeled UNTRUSTED)
- prompt.sh: prompt assembly + pre-run dedupe check
- guard.sh: pre-invocation head-freshness check (owns the GitHub token)
- install.sh: pinned Muse CLI install with SHA256 verification
- run.sh: headless agent invocation (no GitHub token in env)
- post.sh: staleness re-check, render, inline threads, post
- ranges.pl: diff-range extractor (JSON, escape-safe)
- clean.jq / validate.jq / dedupe.jq / fallback.jq: finding/dedupe filters
- schema.json: agent output contract
- test.sh: regression suite (runs in muse-review-selftest.yml)

## Prerequisites per repo

- Secret META_API_KEY (repo Settings -> Secrets and variables -> Actions)
- Optional repo variable: MUSE_REASONING_EFFORT
- Optional repo variable: MUSE_MODEL (overrides the CLI default model)
