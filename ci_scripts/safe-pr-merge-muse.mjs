const MUSE_BOT_LOGIN = 'github-actions[bot]';
const MUSE_CODE_WORKFLOW_PATH = '.github/workflows/muse-code-review.yml';
const MUSE_COMMENT_WORKFLOW_PATH = '.github/workflows/muse-comment-review.yml';
const MUSE_TRIGGER_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const MUSE_MARKER_RE =
  /^<!--\s*muse-code-review\s+sha:([0-9a-f]{40})\s+base:([0-9a-f]{10})\s*-->/i;
const MUSE_WORKFLOW_URL_RE =
  /^Workflow:\s*https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/actions\/runs\/(\d+)\b/m;
const MUSE_POSITIVE_VERDICT_RE =
  /\b(?:no\s+(?:[a-z-]+\s+){0,3}(?:issues?|findings?|bugs?|regressions?|vulnerabilit(?:y|ies)|concerns?|defects?|problems?)|looks?\s+good|ready\s+to\s+merge|safe\s+to\s+merge|clean(?:\s+review)?|lgtm)\b/i;
const MUSE_BAD_VERDICT_RE =
  /\b(?:do\s+not\s+merge|don't\s+merge|cannot\s+(?:merge|complete|read|review|verify)|could\s+not\s+(?:complete|read|review|verify)|unable\s+to\s+(?:complete|read|review|verify)|not\s+ready|block(?:s|ed|ing)?\s*merge|changes\s+requested|did\s+not\s+(?:review|return|complete)|no\s+review\s+is\s+posted|incomplete|partial|truncated|malformed|quota|unverified|re-?run)\b/i;
const MUSE_BAD_STEPS_RE =
  /\b(?:do\s+not\s+merge|don't\s+merge|must\s+(?:fix|address|resolve)|block(?:er|ing)?|before\s+merg(?:e|ing)|re-?run|restor(?:e|ing)|fix|resolve|address|investigate|check\s+(?:the\s+)?(?:workflow|logs))\b/i;

function isMuseBot(item) {
  if (item?.user) {
    return item.user.login === MUSE_BOT_LOGIN && item.user.type === 'Bot';
  }
  return item?.author === MUSE_BOT_LOGIN;
}

function getMuseWorkflowKind(wf) {
  if (
    wf?.path === MUSE_CODE_WORKFLOW_PATH ||
    (!wf?.path && wf?.name === 'Muse Code Review')
  ) {
    return 'code';
  }
  if (
    wf?.path === MUSE_COMMENT_WORKFLOW_PATH ||
    (!wf?.path && wf?.name === 'Muse Comment Review')
  ) {
    return 'comment';
  }
  return null;
}

function extractSections(body) {
  const sections = new Map();
  const headingRe = /^##\s+([^\r\n]+)\r?\n/gm;
  const matches = [...body.matchAll(headingRe)];
  for (let i = 0; i < matches.length; i += 1) {
    const title = matches[i][1].trim().toLowerCase();
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : body.length;
    sections.set(title, body.slice(start, end).trim());
  }
  return sections;
}

export function evaluateMuseGate(
  snapshot,
  headSha,
  baseName,
  baseSha,
  baseGate,
  repo = ''
) {
  const headLow = headSha.toLowerCase();
  const basePrefix = baseSha.slice(0, 10).toLowerCase();
  const wfRuns = snapshot?.workflowRuns ?? [];

  const inFlight = wfRuns.some((wf) => {
    const kind = getMuseWorkflowKind(wf);
    if (!kind || String(wf?.status ?? '').toLowerCase() === 'completed') {
      return false;
    }
    return (
      kind === 'code' &&
      (!wf?.head_sha || String(wf.head_sha).toLowerCase() === headLow)
    );
  });
  if (inFlight) {
    return {
      clean: false,
      inFlight: true,
      hasActiveFindings: false,
      reason: 'Muse Code Review workflow is still running on current head',
    };
  }

  const minMs = Math.max(
    (baseGate?.effectiveFloorMs ?? 0) + 1,
    baseGate?.headPushMs ?? 0
  );

  const museInlineComments = (snapshot?.reviewComments ?? []).filter(
    (c) =>
      isMuseBot(c) &&
      String(c?.commit_id ?? c?.commit ?? '').toLowerCase() === headLow &&
      String(c?.body ?? '').includes('Useful? React with')
  );
  const hasInlineSince = (floorMs, reviewId = null) =>
    museInlineComments.some((c) => {
      const cRevId = c?.pull_request_review_id;
      const cMs = Date.parse(c?.created_at ?? c?.createdAt ?? '');
      if (reviewId !== null && cRevId != null) {
        return (
          Number(cRevId) === reviewId || (Number.isFinite(cMs) && cMs > floorMs)
        );
      }
      return !Number.isFinite(cMs) || cMs >= floorMs;
    });

  const museReviews = (snapshot?.reviews ?? [])
    .filter(
      (r) =>
        isMuseBot(r) && String(r?.body ?? '').includes('<!-- muse-code-review')
    )
    .map((r, idx) => ({
      id: Number(r?.id ?? idx + 1),
      commitId: String(r?.commit_id ?? r?.commit ?? '').toLowerCase(),
      submittedAt: r?.submitted_at ?? r?.submittedAt ?? '',
      ms: Date.parse(r?.submitted_at ?? r?.submittedAt ?? ''),
      body: String(r?.body ?? ''),
    }))
    .sort((a, b) => a.ms - b.ms || a.id - b.id);

  const matchingHeadBase = museReviews.filter((r) => {
    const m = MUSE_MARKER_RE.exec(r.body.trimStart());
    return (
      m &&
      r.commitId === headLow &&
      m[1].toLowerCase() === headLow &&
      m[2].toLowerCase() === basePrefix &&
      Number.isFinite(r.ms) &&
      r.ms >= minMs
    );
  });

  if (matchingHeadBase.length === 0) {
    return {
      clean: false,
      inFlight: false,
      hasActiveFindings: hasInlineSince(minMs),
      reason: `Missing clean Muse code review receipt for ${headLow.slice(0, 10)} on base ${basePrefix}`,
    };
  }

  const latest = matchingHeadBase[matchingHeadBase.length - 1];
  const museInlineOnLatest = hasInlineSince(latest.ms, latest.id);
  const pendingCommentReq = (snapshot?.issueComments ?? []).some((c) => {
    const assoc = String(c?.author_association ?? c?.authorAssociation ?? '');
    if (!MUSE_TRIGGER_ASSOCIATIONS.has(assoc)) return false;
    const line1 = String(c?.body ?? '')
      .replace(/\r/g, '')
      .split('\n', 1)[0]
      .replace(/[ \t\f\v]+$/, '')
      .toLowerCase();
    const ts = Date.parse(c?.created_at ?? c?.createdAt ?? '');
    return line1 === '@muse review' && Number.isFinite(ts) && ts > latest.ms;
  });
  if (pendingCommentReq) {
    return {
      clean: false,
      inFlight: true,
      hasActiveFindings: false,
      reason: 'A newer @muse review request is still awaiting its Muse receipt',
    };
  }
  const anyPriorFindings = matchingHeadBase.slice(0, -1).some((r) => {
    if (r.body.includes('<!-- muse-fallback:v1 -->')) return false;
    const s = extractSections(r.body);
    const v = s.get('verdict') ?? '';
    return (
      (s.get('findings') ?? '') !== '- No meaningful issues found.' ||
      !MUSE_POSITIVE_VERDICT_RE.test(v) ||
      MUSE_BAD_VERDICT_RE.test(v) ||
      MUSE_BAD_STEPS_RE.test(s.get('suggested next steps') ?? '')
    );
  });
  const laterMuseOnHead = museReviews.some(
    (r) =>
      r.commitId === headLow &&
      (r.ms > latest.ms || (r.ms === latest.ms && r.id > latest.id))
  );
  if (laterMuseOnHead) {
    return {
      clean: false,
      inFlight: false,
      hasActiveFindings: true,
      reason: 'A later Muse review supersedes the base-matching Muse receipt',
    };
  }

  if (latest.body.includes('<!-- muse-fallback:v1 -->')) {
    return {
      clean: false,
      inFlight: false,
      hasActiveFindings: museInlineOnLatest || anyPriorFindings,
      reason: `Muse review for ${headLow.slice(0, 10)} posted a fallback/unavailable notice (not a clean review)`,
    };
  }
  if (latest.body.includes('[... review truncated at ')) {
    return {
      clean: false,
      inFlight: false,
      hasActiveFindings: true,
      reason: 'Muse review output was truncated (fail-closed)',
    };
  }

  const wfMatch = MUSE_WORKFLOW_URL_RE.exec(latest.body);
  if (!wfMatch) {
    return {
      clean: false,
      inFlight: false,
      hasActiveFindings: true,
      reason: 'Muse review is missing a valid Workflow provenance URL',
    };
  }
  const [, wfRepo, wfRunId] = wfMatch;
  if (repo && wfRepo.toLowerCase() !== repo.toLowerCase()) {
    return {
      clean: false,
      inFlight: false,
      hasActiveFindings: true,
      reason: `Muse Workflow URL repository '${wfRepo}' does not match '${repo}'`,
    };
  }
  const linkedRun = wfRuns.find((wf) => String(wf?.id) === wfRunId);
  const wfKind = getMuseWorkflowKind(linkedRun);
  const prNumber = Number(snapshot?.pr?.number ?? 0);
  const prMatchOk =
    !Array.isArray(linkedRun?.pull_requests) ||
    linkedRun.pull_requests.length === 0 ||
    linkedRun.pull_requests.some(
      (p) =>
        Number(p?.number) === prNumber &&
        (!p?.base?.ref || p.base.ref === baseName) &&
        (!p?.base?.sha ||
          String(p.base.sha).toLowerCase().startsWith(basePrefix))
    );
  const runCreatedMs = Date.parse(linkedRun?.created_at ?? '');
  const headAndBranchOk =
    wfKind === 'code'
      ? String(linkedRun?.head_sha ?? '').toLowerCase() === headLow && prMatchOk
      : wfKind === 'comment' &&
        (!linkedRun?.event || linkedRun.event === 'issue_comment') &&
        (!linkedRun?.head_branch ||
          !snapshot?.defaultBranch ||
          linkedRun.head_branch === snapshot.defaultBranch) &&
        (!Number.isFinite(runCreatedMs) || runCreatedMs <= latest.ms);
  if (
    !linkedRun ||
    !wfKind ||
    String(linkedRun.status).toLowerCase() !== 'completed' ||
    String(linkedRun.conclusion).toLowerCase() !== 'success' ||
    !headAndBranchOk
  ) {
    return {
      clean: false,
      inFlight: false,
      hasActiveFindings: true,
      reason: `Muse Workflow run '${wfRunId}' could not be verified as a successful Muse review run for ${headLow.slice(0, 10)}`,
    };
  }

  const sections = extractSections(latest.body);
  const verdictText = sections.get('verdict') ?? '';
  const findingsText = sections.get('findings') ?? '';
  const stepsText = sections.get('suggested next steps') ?? '';
  const hasStepsHeading = sections.has('suggested next steps');

  if (
    !verdictText ||
    !MUSE_POSITIVE_VERDICT_RE.test(verdictText) ||
    MUSE_BAD_VERDICT_RE.test(verdictText) ||
    findingsText !== '- No meaningful issues found.' ||
    !hasStepsHeading ||
    MUSE_BAD_STEPS_RE.test(stepsText) ||
    museInlineOnLatest
  ) {
    return {
      clean: false,
      inFlight: false,
      hasActiveFindings: true,
      reason: `Muse review for ${headLow.slice(0, 10)} reported findings or non-clean verdict`,
    };
  }

  return {
    clean: true,
    inFlight: false,
    hasActiveFindings: false,
    reason: null,
  };
}
