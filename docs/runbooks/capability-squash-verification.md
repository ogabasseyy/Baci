# Verify capability evidence after a squash merge

A squash keeps the reviewed files on main but can leave the original
`source_revision` outside its history. When a push to main changes the
register, the capability action checks for that exact commit. If missing,
it retrieves its objects and ancestry from the same GitHub repository
using the job's read-only token. It does not check out the fetched code,
move branch refs or pass the token to the binding suite.

Check **Restore reviewed capability commit after squash** and **Test
capability register binding** in the main push run. The normal checks for
review time, ancestry, digests and changed citations still apply. Pull
requests and merge queues do not run the recovery step.

## Reproduce a main push

Use a clean, full-history, single-branch clone on the pushed commit and
an authenticated GitHub CLI with repository read access. For a multi-commit
push, set BASE_SHA to the previous main tip from the push event.

```bash
export BASE_SHA="$(git rev-parse HEAD^)"
export GITHUB_EVENT_NAME=push GITHUB_REPOSITORY=ogabasseyy/Baci
export BACI_REGISTER_REQUIRE_FRESH=1
python3 vps-workers/baci-editorial-context/capability_squash_fetch.py
python3 vps-workers/baci-editorial-context/capability_gate.py
```

If the fetch fails, check read access and the recorded SHA. Never substitute
HEAD for an unavailable commit. If the reviewed commit is genuinely lost
or the evidence differs, review the affected claims against the merged
tree, update the register and access map, advance the timestamp and
[regenerate both digests](../product/capability-evidence-workflow.md).
For a register-only refresh, cite the reviewed main commit directly.
