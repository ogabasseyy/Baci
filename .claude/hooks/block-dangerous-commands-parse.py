#!/usr/bin/env python3
"""Flag-, control-flow-, and quote-aware command parser for PreToolUse hook."""

from __future__ import annotations

import importlib.util
import os
import posixpath
import re
import sys
import urllib.parse

_DIR = os.path.dirname(os.path.abspath(__file__))

def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, os.path.join(_DIR, filename))
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

_SHELL = _load("bdc_shell", "block-dangerous-commands-shell.py")
_UNWRAP = _load("bdc_unwrap", "block-dangerous-commands-unwrap.py")
_VARS = _load("bdc_vars", "block-dangerous-commands-vars.py")
_LAUNCH = _load("bdc_launchers", "block-dangerous-commands-launchers.py")
SHELL_NAMES, scan_shell = _SHELL.SHELL_NAMES, _SHELL.scan_shell
unwrap_command, record_export_assignments = _UNWRAP.unwrap_command, _UNWRAP.record_export_assignments
parse_shell_invocation, shell_reads_stdin = _UNWRAP.parse_shell_invocation, _UNWRAP.shell_reads_stdin
render_stream_producer = _UNWRAP.render_stream_producer
SHELL_KEYWORDS, has_dynamic, strip_markers = _VARS.SHELL_KEYWORDS, _VARS.has_dynamic, _VARS.strip_markers
gh_api_is_write_request, gh_api_has_unsafe_payload = _VARS.gh_api_is_write_request, _VARS.gh_api_has_unsafe_payload
_is_dangerous_git_cfg, _is_dangerous_git_subcmd = _VARS.is_dangerous_git_cfg, _VARS.is_dangerous_git_subcmd
check_code_launcher, code_interpreter_reads_stdin = _LAUNCH.check_code_launcher, _LAUNCH.code_interpreter_reads_stdin

GIT_DENY_REASON = "Direct pushes to main/master and git push --no-verify are blocked by local branch protection. Push a feature branch with hooks enabled and merge via PR."
GH_DENY_REASON = "Raw 'gh pr merge' is blocked on private GitHub Free so required checks, strict base sync, thread resolution, and Codex review are enforced locally. Run: node ci_scripts/safe-pr-merge.mjs <pr> --squash"

PROTECTED_BRANCH_REFS = frozenset({"main", "master", "refs/heads/main", "refs/heads/master"})
IMMUTABLE_TAG_PREFIXES = (
    "ogabassey-rollout-claim/", "ogabassey-rollout-progress/", "ogabassey-semantic-admission/",
    "refs/tags/ogabassey-rollout-claim/", "refs/tags/ogabassey-rollout-progress/", "refs/tags/ogabassey-semantic-admission/",
)
GH_API_PROTECTED_WRITE_RE = re.compile(
    r"(?:^|/)(?:pulls/[^/\s]+/merge|merges|git/refs(?:/[^\s?]*)?|branches/[^/\s]+/(?:protection(?:/[^\s?]*)?|rename)|rulesets(?:/[^\s?]*)?|contents/[^\s?]*)(?:$|[/?])|(?:^|/)repos/[^/\s/?]+/[^/\s/?]+$"
)
GH_API_GRAPHQL_RE = re.compile(r"(?:^|/)graphql(?:$|[/?])")
GH_MERGE_MUTATION_RE = re.compile(
    r"\b(?:mergePullRequest|enablePullRequestAutoMerge|createRef|updateRef|deleteRef|updateRefs|createCommitOnBranch|(?:create|update|delete)(?:BranchProtectionRule|RepositoryRuleset))\b"
)
GH_SHORT_VALUE_FLAGS = frozenset({"R", "A", "b", "F", "f", "H", "p", "q", "t", "X"})
GH_LONG_VALUE_FLAGS = frozenset({
    "--repo", "--author-email", "--body", "--body-file", "--match-head-commit",
    "--subject", "--method", "--header", "--jq", "--preview", "--input", "--field", "--raw-field",
})
GH_MERGE_ACTION_FLAGS = frozenset({"--squash", "-s", "--merge", "-m", "--rebase", "-r", "--auto", "--admin"})
GIT_GLOBAL_LONG_VALUE_FLAGS = frozenset({"--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"})
GIT_PUSH_LONG_VALUE_FLAGS = frozenset({"--repo", "--recurse-submodules", "--receive-pack", "--exec", "--push-option"})


def _resolve_exe(tokens: list[str]) -> str:
    stripped = unwrap_command(tokens, [], set())
    return os.path.basename(stripped[0]) if stripped else ""

def _code_reads_stdin(raw_tokens: list[str]) -> bool:
    u = unwrap_command(raw_tokens, [], set())
    return bool(u) and code_interpreter_reads_stdin(os.path.basename(u[0]), u[1:])

def check_gh(args: list[str]) -> str | None:
    pos, flags, disable_auto, help_flag, after_dd, dyn_before_dd, i = [], set(), False, False, False, False, 0
    while i < len(args):
        t = args[i]
        if after_dd:
            pos.append(t)
        elif t == "--":
            after_dd = True
        elif t.startswith("--"):
            name, sep, val = t.partition("=")
            if has_dynamic(name) or (sep and name != "--repo" and has_dynamic(val)):
                dyn_before_dd = True
            flags.add(name)
            if name == "--disable-auto" and (not sep or val.lower() in {"true", "1"}):
                disable_auto = True
            elif name == "--help" and (not sep or val.lower() in {"true", "1"}):
                help_flag = True
            elif not sep and name in GH_LONG_VALUE_FLAGS:
                if name != "--repo" and i + 1 < len(args) and has_dynamic(args[i + 1]):
                    dyn_before_dd = True
                i += 1
        elif t.startswith("-") and len(t) > 1:
            if has_dynamic(t[:2]):
                dyn_before_dd = True
            for idx, ch in enumerate(t[1:], start=1):
                flags.add(f"-{ch}")
                help_flag = help_flag or ch == "h"
                if ch in GH_SHORT_VALUE_FLAGS:
                    v = t[idx + 1 :] if idx + 1 < len(t) else (args[i + 1] if i + 1 < len(args) else "")
                    if ch != "R" and has_dynamic(v):
                        dyn_before_dd = True
                    if idx + 1 == len(t):
                        i += 1
                    break
        else:
            if has_dynamic(t):
                dyn_before_dd = True
            pos.append(t)
        i += 1

    if not pos or has_dynamic(pos[0]):
        return GH_DENY_REASON if pos else None
    if pos[0] == "pr" and (len(pos) < 2 or has_dynamic(pos[1])):
        return GH_DENY_REASON
    if pos[:2] == ["pr", "merge"]:
        if dyn_before_dd or any(has_dynamic(p) for p in pos[2:]):
            return GH_DENY_REASON
        return None if help_flag or (disable_auto and not (flags & GH_MERGE_ACTION_FLAGS)) else GH_DENY_REASON
    if pos[0] == "alias" and (len(pos) < 2 or has_dynamic(pos[1]) or pos[1] == "set"):
        return GH_DENY_REASON
    if pos[0] == "auth":
        if len(pos) < 2 or has_dynamic(pos[1]) or pos[1] != "status" or "--show-token" in flags or "-t" in flags or dyn_before_dd or any(has_dynamic(p) for p in pos[2:]):
            return GH_DENY_REASON
    if pos[:1] == ["api"]:
        endpoints = pos[1:]
        if not endpoints or any(has_dynamic(e.rsplit("/", 1)[-1].split("?", 1)[0]) for e in endpoints):
            return GH_DENY_REASON
        clean_eps = [posixpath.normpath(urllib.parse.unquote(strip_markers(e).split("?", 1)[0])) for e in endpoints]
        is_write = gh_api_is_write_request(args)
        is_graphql = any(GH_API_GRAPHQL_RE.search(e) for e in clean_eps) or any(GH_API_GRAPHQL_RE.search(strip_markers(t)) for t in args)
        if any(GH_MERGE_MUTATION_RE.search(t) for t in args) or (
            is_write and (any(GH_API_PROTECTED_WRITE_RE.search(e) for e in clean_eps) or any(not is_graphql and has_dynamic(e) for e in endpoints))
        ) or gh_api_has_unsafe_payload(args, is_graphql):
            return GH_DENY_REASON
    return None

def check_git(args: list[str], env_flags: set[str]) -> str | None:
    i, cfg_overridden = 0, False
    while i < len(args):
        t = args[i]
        if t in {"-h", "--help", "-v", "--version"}:
            return None
        if t == "--":
            i += 1
            break
        if t == "--exec-path" or t.startswith("--exec-path="):
            return GIT_DENY_REASON
        if t in GIT_GLOBAL_LONG_VALUE_FLAGS:
            cfg_overridden = cfg_overridden or (
                t == "--config-env" and (i + 1 >= len(args) or _is_dangerous_git_cfg(args[i + 1]))
            )
            i += 2
            continue
        if t.startswith("--config-env=") and _is_dangerous_git_cfg(t):
            cfg_overridden = True
        if t.startswith("-") and has_dynamic(t):
            return GIT_DENY_REASON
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
    if i < len(args) and has_dynamic(args[i]):
        return GIT_DENY_REASON
    sub = args[i] if i < len(args) else ""
    if _is_dangerous_git_subcmd(sub, args[i + 1 :]):
        return GIT_DENY_REASON
    if sub != "push":
        return None
    if "hooks_bypass_env" in env_flags or any(has_dynamic(t) for t in args[i + 1 :]):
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

def check_script(script: str, depth: int = 0, inherited_env: set[str] | None = None) -> str | None:
    if depth > 8:
        return GH_DENY_REASON
    commands, subs = scan_shell(
        script, resolve_exe=_resolve_exe, shell_reads_stdin=shell_reads_stdin,
        code_reads_stdin=_code_reads_stdin, render_stream_producer=render_stream_producer,
    )
    script_env_flags: set[str] = set(inherited_env or ())
    nested: list[tuple[str, set[str]]] = []
    queue: list[tuple[list[str], set[str]]] = [(c, set()) for c in commands]
    idx = 0
    while idx < len(queue):
        raw_tokens, extra_env = queue[idx]
        idx += 1
        cmd_env_flags = set(script_env_flags) | extra_env
        cmd_subs: list[str] = []
        tokens = unwrap_command(raw_tokens, cmd_subs, cmd_env_flags)
        for s in cmd_subs:
            if has_dynamic(s):
                return GH_DENY_REASON
            nested.append((s, set(cmd_env_flags)))
        if not tokens:
            script_env_flags.update(cmd_env_flags)
            if "exec_hijack_env" in script_env_flags:
                return GIT_DENY_REASON
            continue
        record_export_assignments(tokens, script_env_flags)
        if "exec_hijack_env" in cmd_env_flags or "exec_hijack_env" in script_env_flags:
            return GIT_DENY_REASON
        if tokens[0] not in SHELL_KEYWORDS:
            base_exe = os.path.basename(tokens[0])
            if not base_exe or has_dynamic(base_exe) or tokens[0].startswith(_LAUNCH.TEMP_SCRIPT_PREFIXES):
                return GH_DENY_REASON
        exe, rest = os.path.basename(tokens[0]), tokens[1:]
        extra_cmds: list[list[str]] = []
        if reason := check_code_launcher(exe, rest, has_dynamic, extra_cmds):
            return reason
        for ec in extra_cmds:
            queue.append((ec, set(cmd_env_flags)))
        if exe in SHELL_NAMES:
            if any(t == "expand_aliases" or (t.startswith("-") and not t.startswith("--") and "i" in t[1:]) for t in rest):
                return GH_DENY_REASON
            has_c, _, operands = parse_shell_invocation(exe, rest)
            if has_c:
                if not operands or has_dynamic(operands[0]):
                    return GH_DENY_REASON
                nested.append((operands[0], set(cmd_env_flags)))
            elif operands and (operands[0] == "-" or has_dynamic(operands[0]) or operands[0].startswith(_LAUNCH.TEMP_SCRIPT_PREFIXES)):
                return GH_DENY_REASON
        elif exe == "eval":
            ev_args = rest[1:] if rest and rest[0] == "--" else rest
            if ev_args:
                joined = " ".join(ev_args)
                if has_dynamic(joined):
                    return GH_DENY_REASON
                nested.append((joined, set(cmd_env_flags)))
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
