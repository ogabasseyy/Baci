"""Restore a reviewed commit omitted by a squash, before the main push gate.

Only the trusted push step has a read token. Fetch objects, never check out
branch code or substitute the squash commit for the original review.
"""
import json
import os
import re
import subprocess
from pathlib import Path

from capability_gate_paths import REGISTER_PATH


def restore_review(base, cwd="."):
    if not re.fullmatch(r"[0-9a-f]{40}", base):
        raise ValueError("Invalid push baseline")
    if base != "0" * 40:
        changed = subprocess.run(
            ["git", "diff", "--quiet", base, "HEAD", "--", REGISTER_PATH], cwd=cwd)
        if changed.returncode == 0:
            return False
        if changed.returncode != 1:
            changed.check_returncode()

    revision = json.loads(Path(cwd, REGISTER_PATH).read_text())["source_revision"]
    if not isinstance(revision, str) or not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("Expected a full source_revision commit SHA")
    if subprocess.run(["git", "cat-file", "-e", revision], cwd=cwd,
                      stderr=subprocess.DEVNULL).returncode == 0:
        _require_commit(revision, cwd)
        return False

    repo = os.environ["GITHUB_REPOSITORY"]
    if not re.fullmatch(r"[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+", repo):
        raise ValueError("Invalid GitHub repository")
    # Full ancestry matters for the existing merge-base checks. The helper
    # reads GH_TOKEN from the environment without persisting it in Git config.
    subprocess.run([
        "git", "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
        "fetch", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules",
        f"https://github.com/{repo}.git", revision,
    ], cwd=cwd, check=True, timeout=120)
    _require_commit(revision, cwd)
    print(f"Restored reviewed source commit {revision} for capability verification")
    return True


def _require_commit(revision, cwd):
    if subprocess.check_output(["git", "cat-file", "-t", revision], cwd=cwd).strip() != b"commit":
        raise ValueError("source_revision must identify a commit")


if __name__ == "__main__":
    restore_review(os.environ["BASE_SHA"])
