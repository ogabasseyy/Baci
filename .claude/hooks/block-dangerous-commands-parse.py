#!/usr/bin/env python3
"""Flag- and quote-aware command parser for block-dangerous-commands.sh."""

from __future__ import annotations

import importlib.util
import os
import re
import sys

_SHELL_PATH = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    "block-dangerous-commands-shell.py",
)
_SPEC = importlib.util.spec_from_file_location("bdc_shell", _SHELL_PATH)
if _SPEC is None or _SPEC.loader is None:
    raise RuntimeError("Failed to load block-dangerous-commands-shell.py")
_SHELL = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_SHELL)

SHELL_NAMES = _SHELL.SHELL_NAMES
scan_shell = _SHELL.scan_shell
unwrap_command = _SHELL.unwrap_command

GIT_DENY_REASON = (
    "Direct pushes to main/master and git push --no-verify are blocked by local "
    "branch protection. Push a feature branch with hooks enabled and merge via PR."
)
GH_DENY_REASON = (
    "Raw 'gh pr merge' is blocked on private GitHub Free so required checks, "
    "strict base sync, thread resolution, and Codex review are enforced locally. "
    "Run: node ci_scripts/safe-pr-merge.mjs <pr> --squash"
)

PROTECTED_BRANCH_REFS = frozenset(
    {"main", "master", "refs/heads/main", "refs/heads/master"}
)
GH_API_MERGE_RE = re.compile(r"(?:^|/)pulls/[^/\s]+/merge(?:$|[/?])")

GH_SHORT_VALUE_FLAGS = frozenset({"R", "A", "b", "F", "t"})
GH_LONG_VALUE_FLAGS = frozenset(
    {
        "--repo",
        "--author-email",
        "--body",
        "--body-file",
        "--match-head-commit",
        "--subject",
    }
)
GH_MERGE_ACTION_FLAGS = frozenset(
    {"--squash", "-s", "--merge", "-m", "--rebase", "-r", "--auto", "--admin"}
)

GIT_GLOBAL_LONG_VALUE_FLAGS = frozenset(
    {"--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"}
)
GIT_PUSH_LONG_VALUE_FLAGS = frozenset(
    {"--repo", "--recurse-submodules", "--receive-pack", "--exec", "--push-option"}
)


def extract_shell_c_script(args: list[str], subs: list[str]) -> None:
    """Queue `sh -c <script>` / `bash -lc <script>` operands for inspection."""
    i = 0
    while i < len(args):
        t = args[i]
        if t == "--":
            break
        if t in {"-o", "+o"}:
            i += 2
            continue
        if t == "-c" or (
            t.startswith("-") and not t.startswith("--") and "c" in t[1:]
        ):
            if i + 1 < len(args):
                subs.append(args[i + 1])
            return
        if not t.startswith("-"):
            break
        i += 1


def _gh_api_has_put_method(args: list[str]) -> bool:
    for idx, t in enumerate(args):
        if t in {"-X", "--method"} and idx + 1 < len(args):
            if args[idx + 1].upper() == "PUT":
                return True
        elif t.startswith("-X") and t[2:].upper() == "PUT":
            return True
        elif t.startswith("--method=") and t.split("=", 1)[1].upper() == "PUT":
            return True
    return False


def check_gh(args: list[str]) -> str | None:
    """Inspect arguments after `gh` for raw `gh pr merge` or merge API calls."""
    pos: list[str] = []
    flags: set[str] = set()
    disable_auto = False
    help_flag = False
    after_dd = False
    i = 0
    while i < len(args):
        t = args[i]
        if after_dd:
            pos.append(t)
            i += 1
            continue
        if t == "--":
            after_dd = True
            i += 1
            continue
        if t.startswith("--"):
            name, sep, val = t.partition("=")
            flags.add(name)
            if name == "--disable-auto" and (
                not sep or val.lower() in {"true", "1"}
            ):
                disable_auto = True
            elif name == "--help" and (not sep or val.lower() in {"true", "1"}):
                help_flag = True
            elif not sep and name in GH_LONG_VALUE_FLAGS:
                i += 1
            i += 1
            continue
        if t.startswith("-") and len(t) > 1:
            for idx, ch in enumerate(t[1:], start=1):
                flags.add(f"-{ch}")
                if ch == "h":
                    help_flag = True
                if ch in GH_SHORT_VALUE_FLAGS:
                    if idx + 1 == len(t):
                        i += 1
                    break
            i += 1
            continue
        pos.append(t)
        i += 1

    if pos[:2] == ["pr", "merge"]:
        if help_flag:
            return None
        if disable_auto and not (flags & GH_MERGE_ACTION_FLAGS):
            return None
        return GH_DENY_REASON

    if pos[:1] == ["api"]:
        is_put = _gh_api_has_put_method(args)
        for t in args:
            if "mergePullRequest" in t or "enablePullRequestAutoMerge" in t:
                return GH_DENY_REASON
            if is_put and GH_API_MERGE_RE.search(t):
                return GH_DENY_REASON
    return None


def check_git(args: list[str]) -> str | None:
    """Inspect arguments after `git` for `push --no-verify` or main/master push."""
    i = 0
    while i < len(args):
        t = args[i]
        if t in {"-h", "--help", "-v", "--version"}:
            return None
        if t == "--":
            i += 1
            break
        if t in GIT_GLOBAL_LONG_VALUE_FLAGS:
            i += 2
            continue
        if t.startswith("-") and not t.startswith("--") and len(t) > 1:
            for idx, ch in enumerate(t[1:], start=1):
                if ch in {"C", "c"}:
                    if idx + 1 == len(t):
                        i += 1
                    break
            i += 1
            continue
        if t.startswith("-"):
            i += 1
            continue
        break

    if i >= len(args) or args[i] != "push":
        return None

    i += 1
    push_pos: list[str] = []
    after_dd = False
    while i < len(args):
        t = args[i]
        if after_dd:
            push_pos.append(t)
            i += 1
            continue
        if t == "--":
            after_dd = True
            i += 1
            continue
        if t in {"-h", "--help"}:
            return None
        if t == "--no-verify" or t.startswith("--no-verify="):
            return GIT_DENY_REASON
        if t in GIT_PUSH_LONG_VALUE_FLAGS:
            i += 2
            continue
        if t.startswith("-") and not t.startswith("--") and len(t) > 1:
            for idx, ch in enumerate(t[1:], start=1):
                if ch == "o":
                    if idx + 1 == len(t):
                        i += 1
                    break
            i += 1
            continue
        if t.startswith("-"):
            i += 1
            continue
        push_pos.append(t)
        i += 1

    for refspec in push_pos[1:]:
        spec = refspec.lstrip("+")
        target = spec.split(":", 1)[1] if ":" in spec else spec
        if target in PROTECTED_BRANCH_REFS:
            return GIT_DENY_REASON
    return None


def check_script(script: str, depth: int = 0) -> str | None:
    if depth > 8:
        return None
    commands, subs = scan_shell(script)
    for raw_tokens in commands:
        tokens = unwrap_command(raw_tokens, subs)
        if not tokens:
            continue
        exe = os.path.basename(tokens[0])
        rest = tokens[1:]
        if exe in SHELL_NAMES:
            extract_shell_c_script(rest, subs)
        elif exe == "gh":
            reason = check_gh(rest)
            if reason:
                return reason
        elif exe == "git":
            reason = check_git(rest)
            if reason:
                return reason
    for sub in subs:
        reason = check_script(sub, depth + 1)
        if reason:
            return reason
    return None


def main() -> int:
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if not command:
        return 0
    reason = check_script(command)
    if reason:
        sys.stdout.write(reason)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
