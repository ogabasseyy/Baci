#!/usr/bin/env python3
"""Flag-, control-flow-, and quote-aware command parser for PreToolUse hook."""

from __future__ import annotations

import importlib.util
import os
import re
import sys

_SHELL_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "block-dangerous-commands-shell.py")
_SPEC = importlib.util.spec_from_file_location("bdc_shell", _SHELL_PATH)
if _SPEC is None or _SPEC.loader is None:
    raise RuntimeError("Failed to load block-dangerous-commands-shell.py")
_SHELL = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_SHELL)
SHELL_NAMES, scan_shell = _SHELL.SHELL_NAMES, _SHELL.scan_shell

GIT_DENY_REASON = "Direct pushes to main/master and git push --no-verify are blocked by local branch protection. Push a feature branch with hooks enabled and merge via PR."
GH_DENY_REASON = "Raw 'gh pr merge' is blocked on private GitHub Free so required checks, strict base sync, thread resolution, and Codex review are enforced locally. Run: node ci_scripts/safe-pr-merge.mjs <pr> --squash"

PROTECTED_BRANCH_REFS = frozenset({"main", "master", "refs/heads/main", "refs/heads/master"})
SHELL_CONTROL_WORDS = frozenset({"if", "then", "elif", "else", "while", "until", "do", "!", "{", "}", "time", "coproc"})
ENV_ASSIGN_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*)=(.*)$", re.DOTALL)
GH_API_MERGE_RE = re.compile(r"(?:^|/)pulls/[^/\s]+/merge(?:$|[/?])")
GH_SHORT_VALUE_FLAGS = frozenset({"R", "A", "b", "F", "t"})
GH_LONG_VALUE_FLAGS = frozenset({"--repo", "--author-email", "--body", "--body-file", "--match-head-commit", "--subject"})
GH_MERGE_ACTION_FLAGS = frozenset({"--squash", "-s", "--merge", "-m", "--rebase", "-r", "--auto", "--admin"})
GIT_GLOBAL_LONG_VALUE_FLAGS = frozenset({"--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"})
GIT_PUSH_LONG_VALUE_FLAGS = frozenset({"--repo", "--recurse-submodules", "--receive-pack", "--exec", "--push-option"})
XARGS_SHORT_VALUE_FLAGS = frozenset({"a", "d", "E", "I", "J", "L", "n", "P", "R", "S", "s"})
XARGS_LONG_VALUE_FLAGS = frozenset({"--arg-file", "--delimiter", "--eof", "--replace", "--max-lines", "--max-args", "--max-procs", "--max-chars", "--process-slot-var"})


def _record_env_bypass(token: str, env_flags: set[str]) -> bool:
    m = ENV_ASSIGN_RE.match(token)
    if not m:
        return False
    key, val = m.group(1), m.group(2).strip().lower()
    if (key == "LEFTHOOK" and val in {"0", "false", "off"}) or key == "LEFTHOOK_EXCLUDE":
        env_flags.add("lefthook_disabled")
    return True


def unwrap_command(tokens: list[str], subs: list[str], env_flags: set[str]) -> list[str]:
    i, n = 0, len(tokens)
    while i < n:
        if tokens[i] in SHELL_CONTROL_WORDS or _record_env_bypass(tokens[i], env_flags):
            i += 1
            continue
        if tokens[i] == "function" and i + 2 < n and tokens[i + 2] == "{":
            i += 3
            continue
        exe = os.path.basename(tokens[i])
        if exe == "env":
            i += 1
            while i < n:
                t = tokens[i]
                if t == "--":
                    i += 1
                    break
                if _record_env_bypass(t, env_flags) or t in {"-i", "-0", "--ignore-environment"}:
                    i += 1
                elif t in {"-u", "--unset", "-C", "--chdir"}:
                    i += 2
                elif t in {"-S", "--split-string"}:
                    if i + 1 < n:
                        subs.append(tokens[i + 1])
                    i += 2
                elif t.startswith("--split-string="):
                    subs.append(t.split("=", 1)[1])
                    i += 1
                elif t.startswith("-S") and len(t) > 2:
                    subs.append(t[2:])
                    i += 1
                elif t.startswith("-") and len(t) > 1:
                    i += 1
                else:
                    break
            continue
        if exe == "command":
            i += 1
            while i < n and tokens[i].startswith("-"):
                if tokens[i] == "--":
                    i += 1
                    break
                if "v" in tokens[i][1:] or "V" in tokens[i][1:]:
                    return []
                i += 1
            continue
        if exe in {"exec", "xargs"}:
            i += 1
            while i < n and tokens[i].startswith("-"):
                t = tokens[i]
                if t == "--":
                    i += 1
                    break
                if exe == "exec":
                    i += 2 if t == "-a" else 1
                elif t in XARGS_LONG_VALUE_FLAGS:
                    i += 2
                elif not t.startswith("--") and len(t) > 1 and t[1] in XARGS_SHORT_VALUE_FLAGS:
                    i += 2 if len(t) == 2 else 1
                else:
                    i += 1
            continue
        if exe in {"builtin", "nohup"}:
            i += 2 if i + 1 < n and tokens[i + 1] == "--" else 1
            continue
        break
    return tokens[i:]


def _resolve_exe(tokens: list[str]) -> str:
    stripped = unwrap_command(tokens, [], set())
    return os.path.basename(stripped[0]) if stripped else ""


def extract_shell_c_script(args: list[str], subs: list[str]) -> None:
    i = 0
    while i < len(args) and args[i] != "--" and args[i].startswith("-"):
        t = args[i]
        if t in {"-o", "+o"}:
            i += 2
        elif t == "-c" or (not t.startswith("--") and "c" in t[1:]):
            if i + 1 < len(args):
                subs.append(args[i + 1])
            return
        else:
            i += 1


def _gh_api_has_put_method(args: list[str]) -> bool:
    for idx, t in enumerate(args):
        if t in {"-X", "--method"} and idx + 1 < len(args) and args[idx + 1].upper() == "PUT":
            return True
        if (t.startswith("-X") and t[2:].upper() == "PUT") or (
            t.startswith("--method=") and t.split("=", 1)[1].upper() == "PUT"
        ):
            return True
    return False


def check_gh(args: list[str]) -> str | None:
    pos, flags, disable_auto, help_flag, after_dd, i = [], set(), False, False, False, 0
    while i < len(args):
        t = args[i]
        if after_dd:
            pos.append(t)
        elif t == "--":
            after_dd = True
        elif t.startswith("--"):
            name, sep, val = t.partition("=")
            flags.add(name)
            if name == "--disable-auto" and (not sep or val.lower() in {"true", "1"}):
                disable_auto = True
            elif name == "--help" and (not sep or val.lower() in {"true", "1"}):
                help_flag = True
            elif not sep and name in GH_LONG_VALUE_FLAGS:
                i += 1
        elif t.startswith("-") and len(t) > 1:
            for idx, ch in enumerate(t[1:], start=1):
                flags.add(f"-{ch}")
                help_flag = help_flag or ch == "h"
                if ch in GH_SHORT_VALUE_FLAGS:
                    if idx + 1 == len(t):
                        i += 1
                    break
        else:
            pos.append(t)
        i += 1

    if pos[:2] == ["pr", "merge"]:
        return None if help_flag or (disable_auto and not (flags & GH_MERGE_ACTION_FLAGS)) else GH_DENY_REASON
    if pos[:1] == ["api"]:
        is_put = _gh_api_has_put_method(args)
        if any(
            "mergePullRequest" in t or "enablePullRequestAutoMerge" in t or (is_put and GH_API_MERGE_RE.search(t))
            for t in args
        ):
            return GH_DENY_REASON
    return None


def check_git(args: list[str], env_flags: set[str]) -> str | None:
    i, hooks_overridden = 0, False
    while i < len(args):
        t = args[i]
        if t in {"-h", "--help", "-v", "--version"}:
            return None
        if t == "--":
            i += 1
            break
        if t in GIT_GLOBAL_LONG_VALUE_FLAGS:
            hooks_overridden = hooks_overridden or (
                t == "--config-env" and i + 1 < len(args) and "core.hookspath" in args[i + 1].lower()
            )
            i += 2
            continue
        if t.startswith("--config-env=") and "core.hookspath" in t.lower():
            hooks_overridden = True
        if t.startswith("-") and not t.startswith("--") and len(t) > 1:
            for idx, ch in enumerate(t[1:], start=1):
                if ch in {"C", "c"}:
                    cfg = args[i + 1] if idx + 1 == len(t) and i + 1 < len(args) else t[idx + 1 :]
                    hooks_overridden = hooks_overridden or (ch == "c" and "core.hookspath" in cfg.lower())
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
    if hooks_overridden or "lefthook_disabled" in env_flags:
        return GIT_DENY_REASON

    i, push_pos, after_dd = i + 1, [], False
    while i < len(args):
        t = args[i]
        if after_dd:
            push_pos.append(t)
        elif t == "--":
            after_dd = True
        elif t in {"-h", "--help"}:
            return None
        elif t == "--no-verify" or t.startswith("--no-verify="):
            return GIT_DENY_REASON
        elif t in GIT_PUSH_LONG_VALUE_FLAGS:
            i += 1
        elif t.startswith("-") and not t.startswith("--") and len(t) > 1:
            for idx, ch in enumerate(t[1:], start=1):
                if ch == "o":
                    if idx + 1 == len(t):
                        i += 1
                    break
        elif not t.startswith("-"):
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
    commands, subs = scan_shell(script, resolve_exe=_resolve_exe)
    for raw_tokens in commands:
        env_flags: set[str] = set()
        tokens = unwrap_command(raw_tokens, subs, env_flags)
        if not tokens:
            continue
        exe, rest = os.path.basename(tokens[0]), tokens[1:]
        if exe in SHELL_NAMES:
            extract_shell_c_script(rest, subs)
        elif exe == "gh" and (reason := check_gh(rest)):
            return reason
        elif exe == "git" and (reason := check_git(rest, env_flags)):
            return reason
    for sub in subs:
        if reason := check_script(sub, depth + 1):
            return reason
    return None


def main() -> int:
    if len(sys.argv) > 1 and (reason := check_script(sys.argv[1])):
        sys.stdout.write(reason)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
