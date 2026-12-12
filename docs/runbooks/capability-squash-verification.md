# Verify capability evidence after a squash merge

After a squash merge, check the push run on main. Automatic branch
deletion can leave a branch-only revision available locally and missing in
CI. For a register-only refresh, cite the reviewed main commit directly.
If a source change was squashed, compare the reviewed revision with the
merged tree and recheck any differences in cited evidence. For a missing
revision, bind the register and access map to the verified merged commit,
advance the review time and regenerate both digests in a follow-up PR.
Verify the push with a fresh single-branch clone that excludes PR history.

See the [capability evidence workflow](../product/capability-evidence-workflow.md) for the digest command.
