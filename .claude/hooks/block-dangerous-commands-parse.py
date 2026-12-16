#!/usr/bin/env python3
"""Flag-, control-flow-, and quote-aware command parser for PreToolUse hook."""

from __future__ import annotations

import importlib.util
import os
import re
import sys

_DIR = os.path.dirname(os.path.abspath(__file__))

def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, os.path.join(_DIR, filename))
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Failed to load {filename}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

_SHELL = _load("bdc_shell", "block-dangerous-commands-shell.py")
_UNWRAP = _load("bdc_unwrap", "block-dangerous-commands-unwrap.py")
SHELL_NAMES, scan_shell = _SHELL.SHELL_NAMES, _SHELL.scan_shell
unwrap_command = _UNWRAP.unwrap_command
record_export_assignments = _UNWRAP.record_export_assignments
parse_shell_invocation = _UNWRAP.parse_shell_invocation
shell_reads_stdin = _UNWRAP.shell_reads_stdin
render_stream_producer = _UNWRAP.render_stream_producer

GIT_DENY_REASON = "Direct pushes to main/master and git push --no-verify are blocked by local branch protection. Push a feature branch with hooks enabled and merge via PR."
GH_DENY_REASON = "Raw 'gh pr merge' is blocked on private GitHub Free so required checks, strict base sync, thread resolution, and Codex review are enforced locally. Run: node ci_scripts/safe-pr-merge.mjs <pr> --squash"

PROTECTED_BRANCH_REFS = frozenset({"main", "master", "refs/heads/main", "refs/heads/master"})
IMMUTABLE_TAG_PREFIXES = (
    "ogabassey-rollout-claim/",
    "ogabassey-rollout-progress/",
    "ogabassey-semantic-admission/",
    "refs/tags/ogabassey-rollout-claim/",
    "refs/tags/ogabassey-rollout-progress/",
    "refs/tags/ogabassey-semantic-admission/",
)
GH_API_MERGE_RE = re.compile(r"(?:^|/)pulls/[^/\s]+/merge(?:$|[/?])")
GH_API_GRAPHQL_RE = re.compile(r"(?:^|/)graphql(?:$|[/?])")
GH_MERGE_MUTATION_RE = re.compile(r"\b(?:mergePullRequest|enablePullRequestAutoMerge)\b")
GH_SHORT_VALUE_FLAGS = frozenset({"R", "A", "b", "F", "t"})
GH_LONG_VALUE_FLAGS = frozenset({"--repo", "--author-email", "--body", "--body-file", "--match-head-commit", "--subject"})
GH_MERGE_ACTION_FLAGS = frozenset({"--squash", "-s", "--merge", "-m", "--rebase", "-r", "--auto", "--admin"})
GIT_GLOBAL_LONG_VALUE_FLAGS = frozenset({"--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"})
GIT_PUSH_LONG_VALUE_FLAGS = frozenset({"--repo", "--recurse-submodules", "--receive-pack", "--exec", "--push-option"})


def _resolve_exe(tokens: list[str]) -> str:
    stripped = unwrap_command(tokens, [], set())
    return os.path.basename(stripped[0]) if stripped else ""


def extract_shell_c_script(exe: str, args: list[str], subs: list[str]) -> None:
    has_c, _, operands = parse_shell_invocation(exe, args)
    if has_c and operands:
        subs.append(operands[0])


def _gh_api_has_put_method(args: list[str]) -> bool:
    for idx, t in enumerate(args):
        if t in {"-X", "--method"} and idx + 1 < len(args) and args[idx + 1].upper() == "PUT":
            return True
        if (t.startswith("-X") and t[2:].upper() == "PUT") or (
            t.startswith("--method=") and t.split("=", 1)[1].upper() == "PUT"
        ):
            return True
    return False


def _gh_api_has_external_payload(args: list[str]) -> bool:
    """Return True if `gh api` reads request body/fields from a file or stdin."""
    api_short_vals = {"F", "H", "q", "X", "p", "f", "t"}
    i = 0
    while i < len(args):
        t = args[i]
        if t == "--":
            break
        if t == "--input" or t.startswith("--input="):
            return True
        val = None
        if t == "--field" and i + 1 < len(args):
            val = args[i + 1]
            i += 1
        elif t.startswith("--field="):
            val = t.split("=", 1)[1]
        elif t.startswith("-") and not t.startswith("--") and len(t) > 1:
            for idx, ch in enumerate(t[1:], start=1):
                if ch in api_short_vals:
                    attached = t[idx + 1 :] if idx + 1 < len(t) else (args[i + 1] if i + 1 < len(args) else "")
                    if ch == "F":
                        val = attached
                    if idx + 1 == len(t):
                        i += 1
                    break
        if val and "=" in val and val.split("=", 1)[1].startswith("@"):
            return True
        i += 1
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
    if pos[:2] == ["alias", "set"]:
        return GH_DENY_REASON
    if pos[:1] == ["api"]:
        is_put = _gh_api_has_put_method(args)
        is_graphql = any(GH_API_GRAPHQL_RE.search(t) for t in args)
        if any(GH_MERGE_MUTATION_RE.search(t) or (is_put and GH_API_MERGE_RE.search(t)) for t in args):
            return GH_DENY_REASON
        if is_graphql and _gh_api_has_external_payload(args):
            return GH_DENY_REASON
    return None


def _is_dangerous_git_cfg(cfg: str) -> bool:
    low = cfg.strip().lower()
    if low.startswith("--config-env="):
        low = low.split("=", 1)[1].strip()
    return "core.hookspath" in low or low.startswith("alias.")


def check_git(args: list[str], env_flags: set[str]) -> str | None:
    i, cfg_overridden = 0, False
    while i < len(args):
        t = args[i]
        if t in {"-h", "--help", "-v", "--version"}:
            return None
        if t == "--":
            i += 1
            break
        if t in GIT_GLOBAL_LONG_VALUE_FLAGS:
            cfg_overridden = cfg_overridden or (
                t == "--config-env" and i + 1 < len(args) and _is_dangerous_git_cfg(args[i + 1])
            )
            i += 2
            continue
        if t.startswith("--config-env=") and _is_dangerous_git_cfg(t):
            cfg_overridden = True
        if t.startswith("-") and not t.startswith("--") and len(t) > 1:
            for idx, ch in enumerate(t[1:], start=1):
                if ch in {"C", "c"}:
                    cfg = args[i + 1] if idx + 1 == len(t) and i + 1 < len(args) else t[idx + 1 :]
                    cfg_overridden = cfg_overridden or (ch == "c" and _is_dangerous_git_cfg(cfg))
                    if idx + 1 == len(t):
                        i += 1
                    break
            i += 1
            continue
        if t.startswith("-"):
            i += 1
            continue
        break

    if cfg_overridden or "git_config_env" in env_flags:
        return GIT_DENY_REASON
    if i < len(args) and args[i] == "config":
        rest_cfg = args[i + 1 :]
        ro = {"--get", "--get-all", "--get-regexp", "--get-urlmatch", "--list", "-l"}
        if not any(t in ro for t in rest_cfg) and any(
            _is_dangerous_git_cfg(t) for t in rest_cfg if not t.startswith("-")
        ):
            return GIT_DENY_REASON
        return None
    if i >= len(args) or args[i] != "push":
        return None
    if "hooks_bypass_env" in env_flags:
        return GIT_DENY_REASON

    i, push_pos, delete_flag, force_flag, after_dd = i + 1, [], False, False, False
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
        elif t in {"--delete"}:
            delete_flag = True
        elif t in {"--force"} or t.startswith("--force-with-lease"):
            force_flag = True
        elif t in GIT_PUSH_LONG_VALUE_FLAGS:
            i += 1
        elif t.startswith("-") and not t.startswith("--") and len(t) > 1:
            for idx, ch in enumerate(t[1:], start=1):
                delete_flag = delete_flag or ch == "d"
                force_flag = force_flag or ch == "f"
                if ch == "o":
                    if idx + 1 == len(t):
                        i += 1
                    break
        elif not t.startswith("-"):
            push_pos.append(t)
        i += 1

    for refspec in push_pos[1:]:
        plus = refspec.startswith("+")
        spec = refspec.lstrip("+")
        src, sep, dst = spec.partition(":")
        target = dst if sep else src
        if target in PROTECTED_BRANCH_REFS:
            return GIT_DENY_REASON
        is_delete = delete_flag or (sep and src == "")
        if target.startswith(IMMUTABLE_TAG_PREFIXES) and (is_delete or force_flag or plus):
            return GIT_DENY_REASON
    return None


def check_script(
    script: str, depth: int = 0, inherited_env: set[str] | None = None
) -> str | None:
    if depth > 8:
        return None
    commands, subs = scan_shell(
        script,
        resolve_exe=_resolve_exe,
        shell_reads_stdin=shell_reads_stdin,
        render_stream_producer=render_stream_producer,
    )
    script_env_flags: set[str] = set(inherited_env or ())
    nested: list[tuple[str, set[str]]] = []
    for raw_tokens in commands:
        cmd_env_flags = set(script_env_flags)
        cmd_subs: list[str] = []
        tokens = unwrap_command(raw_tokens, cmd_subs, cmd_env_flags)
        for s in cmd_subs:
            nested.append((s, set(cmd_env_flags)))
        if not tokens:
            script_env_flags.update(cmd_env_flags)
            continue
        record_export_assignments(tokens, script_env_flags)
        exe, rest = os.path.basename(tokens[0]), tokens[1:]
        if exe in SHELL_NAMES:
            shell_subs: list[str] = []
            extract_shell_c_script(exe, rest, shell_subs)
            for s in shell_subs:
                nested.append((s, set(cmd_env_flags)))
        elif exe == "eval":
            ev_args = rest[1:] if rest and rest[0] == "--" else rest
            if ev_args:
                nested.append((" ".join(ev_args), set(cmd_env_flags)))
        elif exe == "gh" and (reason := check_gh(rest)):
            return reason
        elif exe == "git" and (reason := check_git(rest, cmd_env_flags)):
            return reason
    for s in subs:
        nested.append((s, set(script_env_flags)))
    for sub, sub_env in nested:
        if reason := check_script(sub, depth + 1, sub_env):
            return reason
    return None


def main() -> int:
    if len(sys.argv) > 1 and (reason := check_script(sys.argv[1])):
        sys.stdout.write(reason)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
