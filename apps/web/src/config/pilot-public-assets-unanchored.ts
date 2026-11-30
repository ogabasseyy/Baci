// Unanchored-boot handling for the merchant image pilot gate, split out
// of instrumentation.ts under the repo line ceiling. When the boot gate
// cannot anchor the public tree (no config stash, no standalone path)
// and the lab is OFF, an unrelated boot must not brick on the anchor
// failure itself — but it must not pass a served tree unseen either.
// Resolve every candidate root we can find: detected staged content
// refuses under pilot intent (same as the anchored path) and warns
// without it, and only the anchor failure with nothing found degrades
// to a loud warning. Lab-ON boots never reach here: they demand a
// verified tree and stay fatal in the resolver.
// The residual "found nothing yet" state is explicit: a plant AFTER
// this boot check lands unseen in the local window, and serving it
// later would fail closed (routes + readiness pin allowlisted
// hashes) — detection at boot, not remediation of every future
// plant. Under ALLOW_PROD that local plant window is bounded only by
// operator rollback discipline (see the operations runbook), so
// shorten the collection window and clean up promptly.
import { statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { assertPilotPublicAssets } from './pilot-public-assets';
import { isPublicDirAutoStashed } from './pilot-public-assets-roots';

// Candidate public trees for an unanchored lab-off boot, in check
// order: the cwd tree when the cwd is plausibly the served app root
// (public/ or next.config.* present), plus the tree beside the server
// entry script (custom servers usually live next to their app, e.g.
// `node /app/server.js` serving /app). A bare cwd with a script from
// elsewhere yields no candidates — the served tree is then fully dark
// (see below), which no local probe can illuminate short of a
// filesystem scan. argv[1] absence or garbage resolves harmlessly to a
// missing dir and contributes nothing.
export function unanchoredCandidatePublicDirs(): string[] {
  const candidates: string[] = [];
  const cwd = process.cwd();
  const stats = (path: string) => {
    try {
      return statSync(path);
    } catch {
      return null;
    }
  };
  // Every cwd path below is a string literal on purpose. This module is
  // reachable from instrumentation.ts, and joining a variable file name
  // to the cwd makes Turbopack trace the WHOLE app directory
  // (src, public, tools, stray images) into every server function,
  // which pushed a Vercel function past its 250 MB limit. A file directly
  // in the cwd still counts as whole-project to Turbopack (the CI build
  // warned at next.config.ts), and these are runtime existence checks
  // only, so they opt out of tracing with Turbopack's ignore comment.
  // Checked with a minimal Next 16.4.5 Turbopack build: the comment inside
  // join() silences the warning, also through the stats() wrapper, and
  // the same join without it warns.
  if (
    stats(join(cwd, 'public'))?.isDirectory() ||
    stats(join(/* turbopackIgnore: true */ cwd, 'next.config.ts'))?.isFile() ||
    stats(join(/* turbopackIgnore: true */ cwd, 'next.config.mjs'))?.isFile() ||
    stats(join(/* turbopackIgnore: true */ cwd, 'next.config.js'))?.isFile() ||
    stats(join(/* turbopackIgnore: true */ cwd, 'next.config.cjs'))?.isFile()
  ) {
    candidates.push(join(cwd, 'public'));
  }
  // The server-adjacent candidate is not rooted at the project, so
  // Turbopack does not trace it: the failed release's build log had
  // exactly one "Dynamic filesystem access" warning, at the old cwd join
  // above, none here. Keep the argv value wrapped in dirname(resolve(…))
  // with a literal 'public' (pinned by the trace-scope test).
  const entry = process.argv[1];
  if (entry) {
    const adjacent = join(dirname(resolve(entry)), 'public');
    if (adjacent !== candidates[0] && stats(adjacent)?.isDirectory()) {
      candidates.push(adjacent);
    }
  }
  return candidates;
}

// Checks every candidate above with the shared gate and warns loudly
// about the residual: with zero candidates nothing was checkable, and
// with candidates a custom server rooted anywhere else is still
// unseen. Never throws for the anchor failure itself — lab-off boots
// proceed. Detected staged content in a candidate refuses when the
// operator shows pilot intent (the box is a lab participant; same as
// the anchored path) and warns without it (a foreign tree that may
// belong to a live lab session elsewhere — never mutated, never
// quarantined). Explicit opt-in for passing a boot the gate could not
// check at all: without it a custom server rooted elsewhere serves
// its real public/__pilot tree completely unverified in non-lab
// mode. Strict '1', matching the lab-flag convention; detected staged
// content refuses regardless of this flag when intent is configured.
export const PILOT_UNANCHORED_ACK_FLAG = 'BACI_IMAGE_PILOT_UNANCHORED_ACK';

// Pilot intent: any non-empty BACI_IMAGE_PILOT_* var (or the gate's own
// stash) — EXCEPT the unanchored ACK itself, which opts into an
// unchecked boot and must not count as intent, or candidates-found
// findings upgrade warn→throw and the flag defeats its own downgrade
// (the zero-candidate branch already warns under ACK alone). A
// process with zero pilot configuration — Vercel/serverless
// functions, migrations, workers — has nothing to do with the pilot,
// so an unanchorable lab-off boot there warns; a process the operator
// DID configure for the pilot but that cannot anchor is a loud
// misconfiguration and refuses. This keeps the lab-off fail-closed
// without bricking unrelated production boots.
export function hasPilotIntent(): boolean {
  return Object.keys(process.env).some((key) => {
    if ((process.env[key] ?? '') === '') {
      return false;
    }
    if (key === 'BACI_PILOT_PUBLIC_DIR') {
      return !isPublicDirAutoStashed();
    }
    if (!key.startsWith('BACI_IMAGE_PILOT')) {
      return false;
    }
    // The ACK opts out of intent ONLY at its documented strict '1':
    // any other nonempty value is a misconfigured acknowledgement
    // that keeps intent, so the boot refuses with the actionable
    // message (naming ACK=1) instead of warning past the typo.
    if (key === PILOT_UNANCHORED_ACK_FLAG) {
      return process.env[key] !== '1';
    }
    return true;
  });
}

export function assertUnanchoredPublicTrees(): void {
  const candidates = unanchoredCandidatePublicDirs();
  if (candidates.length === 0) {
    // This boot checked NOTHING. Fail closed when the operator shows
    // pilot intent (explicit ack degrades to a warning); warn when no
    // pilot configuration exists at all — serverless/Vercel functions
    // and unrelated workers structurally cannot anchor, and a lab-only
    // feature must not brick them. (The candidates-found branch below
    // DID check the plausible trees, so its narrower residual keeps
    // the plain warning.)
    if (process.env[PILOT_UNANCHORED_ACK_FLAG] === '1') {
      console.warn(
        'merchant image pilot: startup gate cannot anchor the public tree and found no checkable app tree (bare cwd, no server-adjacent public/); continuing unchecked under BACI_IMAGE_PILOT_UNANCHORED_ACK=1 — staged content elsewhere would be served unverified.'
      );
    } else if (hasPilotIntent()) {
      throw new Error(
        'merchant image pilot: startup gate cannot anchor the public tree and found no checkable app tree (bare cwd, no server-adjacent public/); refusing an unchecked boot — set BACI_PILOT_PUBLIC_DIR to the served tree, or BACI_IMAGE_PILOT_UNANCHORED_ACK=1 to acknowledge the unchecked residual'
      );
    } else {
      console.warn(
        'merchant image pilot: startup gate cannot anchor the public tree and found no checkable app tree (bare cwd, no server-adjacent public/); no pilot configuration detected, continuing unchecked — set BACI_PILOT_PUBLIC_DIR if this process serves the app tree.'
      );
    }
  } else {
    console.warn(
      `merchant image pilot: startup gate cannot anchor the public tree; checked ${candidates.length} candidate tree(s) instead — a custom server rooted elsewhere would be unseen. Set BACI_PILOT_PUBLIC_DIR to silence this.`
    );
  }
  // Intent-gated drift: filler fixtures are synthetic, so drift on a
  // box that never opted into the pilot (deploy-pipeline
  // recompression, smudged checkout) warns instead of bricking an
  // unrelated migration or worker. With pilot intent the box is a
  // lab participant and drift stays fatal (post-build tamper).
  const intent = hasPilotIntent();
  const fillerDrift = intent ? 'throw' : 'warn';
  // Detected staged-merchant shapes refuse under intent (a lab
  // participant serving an unverified candidate must not boot) and
  // warn without it (an unrelated migration or worker that merely
  // runs near an app dir must not brick). Strays warn in both modes
  // (the triage downgrades them itself); nothing here quarantines.
  const contentFindings = intent ? 'throw' : 'warn';
  for (const candidate of candidates) {
    // No quarantine here: a candidate is a FOREIGN tree that may
    // belong to a live lab session elsewhere on the box, and this
    // process must not mutate it. The zero-candidate refusal above
    // is unchanged: checking nothing under pilot intent stays fatal.
    assertPilotPublicAssets(
      candidate,
      undefined,
      fillerDrift,
      contentFindings,
      false
    );
  }
}
