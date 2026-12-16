#!/usr/bin/env python3
"""Shell control-flow, env-bypass, and launcher unwrapping for PreToolUse hook."""

from __future__ import annotations

import importlib.util
import os
import re

_DIR = os.path.dirname(os.path.abspath(__file__))
_SPEC = importlib.util.spec_from_file_location("bdc_vars_u", os.path.join(_DIR, "block-dangerous-commands-vars.py"))
assert _SPEC and _SPEC.loader
_VARS = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_VARS)
_unescape_c = _VARS.unescape_c

SHELL_CONTROL_WORDS = frozenset({"if", "then", "elif", "else", "while", "until", "do", "!", "{", "}", "coproc"})
ENV_ASSIGN_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*)\+?=(.*)$", re.DOTALL)
HOOK_BYPASS_ENV_KEYS = frozenset({
    "LEFTHOOK_EXCLUDE", "LEFTHOOK_CONFIG", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_GLOBAL",
    "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG", "GIT_DIR", "GIT_COMMON_DIR", "GIT_TEMPLATE_DIR",
})
EXEC_HIJACK_ENV_KEYS = frozenset({
    "GIT_EXTERNAL_DIFF", "GIT_SSH", "GIT_SSH_COMMAND", "GIT_ASKPASS", "SSH_ASKPASS",
    "GIT_PAGER", "GIT_EDITOR", "GIT_SEQUENCE_EDITOR", "GIT_EXEC_PATH", "GIT_PROXY_COMMAND",
    "BASH_ENV", "ENV", "ZDOTDIR", "SHELLOPTS", "BASHOPTS", "PROMPT_COMMAND",
    "NODE_OPTIONS", "PYTHONSTARTUP", "PYTHONPATH", "PYTHONINSPECT", "PERL5OPT", "RUBYOPT",
})
XARGS_SHORT_VALUE_FLAGS = frozenset({"a", "d", "E", "I", "J", "L", "n", "P", "R", "S", "s"})
XARGS_LONG_VALUE_FLAGS = frozenset({
    "--arg-file", "--delimiter", "--eof", "--replace", "--max-lines",
    "--max-args", "--max-procs", "--max-chars", "--process-slot-var",
})
TIMEOUT_LONG_VALUE_FLAGS = frozenset({"--kill-after", "--signal"})
STDBUF_LONG_VALUE_FLAGS = frozenset({"--input", "--output", "--error"})
SHELL_INTERPRETERS = frozenset({"sh", "bash", "zsh", "dash", "ksh"})
WRAPPER_SPECS: dict[str, tuple[frozenset[str], frozenset[str], bool]] = {
    "time": (frozenset({"o", "f"}), frozenset({"--output", "--format"}), False),
    "nice": (frozenset({"n"}), frozenset({"--adjustment"}), True),
    "stdbuf": (frozenset({"i", "o", "e"}), STDBUF_LONG_VALUE_FLAGS, True),
    "gstdbuf": (frozenset({"i", "o", "e"}), STDBUF_LONG_VALUE_FLAGS, True),
    "exec": (frozenset({"a"}), frozenset(), False),
    "xargs": (XARGS_SHORT_VALUE_FLAGS, XARGS_LONG_VALUE_FLAGS, True),
    "setsid": (frozenset(), frozenset(), True),
    "caffeinate": (frozenset({"t", "w"}), frozenset(), False),
}


def parse_shell_invocation(exe: str, args: list[str]) -> tuple[bool, bool, list[str]]:
    has_c, has_s, i = False, False, 0
    while i < len(args):
        t = args[i]
        if t in {"--", "-", "+"}:
            i += 1
            break
        if t.startswith("--"):
            i += 2 if t in {"--rcfile", "--init-file"} else 1
            continue
        if not t.startswith(("-", "+")):
            break
        cluster, extra = t[1:], 0
        for idx, ch in enumerate(cluster):
            if ch == "c":
                has_c = True
            elif ch == "s":
                has_s = True
            elif ch in {"o", "O"}:
                attached_o = ch == "o" and idx + 1 < len(cluster) and (
                    exe in {"zsh", "dash", "ksh"} or (exe == "sh" and "c" not in cluster[idx + 1 :])
                )
                if attached_o:
                    break
                extra += 1
        i += 1 + extra
    return has_c, has_s, args[i:]


def shell_reads_stdin(raw_tokens: list[str]) -> bool:
    u = unwrap_command(raw_tokens, [], set())
    if not u or os.path.basename(u[0]) not in SHELL_INTERPRETERS:
        return False
    has_c, has_s, operands = parse_shell_invocation(os.path.basename(u[0]), u[1:])
    return not operands or (has_s and not has_c)


def render_stream_producer(raw_tokens: list[str]) -> str | None:
    if any("\x1e" in t or "\x1d" in t for t in raw_tokens):
        return None
    u = unwrap_command(raw_tokens, [], set())
    if not u:
        return ""
    exe = os.path.basename(u[0])
    if exe == "echo":
        i, interp = 1, False
        while i < len(u) and re.fullmatch(r"-[neE]+", u[i]):
            for ch in u[i][1:]:
                if ch == "e":
                    interp = True
                elif ch == "E":
                    interp = False
            i += 1
        body = " ".join(u[i:])
        return _unescape_c(body) if interp else body
    if exe == "printf":
        i = 1
        while i < len(u) and u[i].startswith("-"):
            if u[i] == "--":
                i += 1
                break
            if u[i] == "-v":
                return ""
            return None
        if i >= len(u):
            return ""
        raw_fmt, args = u[i], u[i + 1 :]
        parts: list[tuple[str, str]] = []
        pos = 0
        while pos < len(raw_fmt):
            pct = raw_fmt.find("%", pos)
            if pct == -1:
                parts.append(("lit", _unescape_c(raw_fmt[pos:])))
                break
            if pct > pos:
                parts.append(("lit", _unescape_c(raw_fmt[pos:pct])))
            if pct + 1 >= len(raw_fmt) or raw_fmt[pct + 1] not in {"%", "s", "b"}:
                return None
            spec = raw_fmt[pct + 1]
            parts.append(("lit", "%") if spec == "%" else ("arg", spec))
            pos = pct + 2
        has_arg_spec = any(kind == "arg" for kind, _ in parts)
        if not has_arg_spec:
            return "".join(val for _, val in parts)
        remaining = list(args) if args else [""]
        rendered: list[str] = []
        while remaining:
            for kind, val in parts:
                if kind == "lit":
                    rendered.append(val)
                else:
                    arg = remaining.pop(0) if remaining else ""
                    rendered.append(_unescape_c(arg) if val == "b" else arg)
        return "".join(rendered)
    return None


def record_env_bypass(token: str, env_flags: set[str]) -> bool:
    m = ENV_ASSIGN_RE.match(token)
    if not m:
        return False
    key, val = m.group(1), m.group(2).strip().lower()
    if key in EXEC_HIJACK_ENV_KEYS or key.startswith(("DYLD_", "LD_", "BASH_FUNC_")):
        env_flags.add("exec_hijack_env")
    elif key in HOOK_BYPASS_ENV_KEYS or key.startswith(("GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_")):
        env_flags.add("hooks_bypass_env")
        if key.startswith("GIT_"):
            env_flags.add("git_config_env")
    elif key == "LEFTHOOK" and val not in {"1", "true"}:
        env_flags.add("hooks_bypass_env")
    return True


def record_export_assignments(tokens: list[str], env_flags: set[str]) -> None:
    if not tokens:
        return
    head = os.path.basename(tokens[0])
    if head in {"export", "declare", "typeset"}:
        for tok in tokens[1:]:
            if not tok.startswith("-"):
                record_env_bypass(tok, env_flags)


def _skip_flag_cluster(t: str, short_val_chars: set[str]) -> bool:
    """Return True if a short-flag cluster ends with a value-taking flag needing next arg."""
    for idx, ch in enumerate(t[1:], start=1):
        if ch in short_val_chars:
            return idx + 1 == len(t)
    return False


def _has_unq_dyn(t: str) -> bool:
    return "\x1d" in t or bool(re.search(r"\x1e(?![\"])", t))


def unwrap_command(tokens: list[str], subs: list[str], env_flags: set[str]) -> list[str]:
    i, n, in_wrapper = 0, len(tokens), False
    while i < n:
        if in_wrapper and _has_unq_dyn(tokens[i]):
            return ["\x1e?\x1f"]
        if tokens[i] in {"function", "coproc"} and i + 2 < n and tokens[i + 2] == "{":
            i += 3
            continue
        if tokens[i] in SHELL_CONTROL_WORDS or (not in_wrapper and record_env_bypass(tokens[i], env_flags)):
            i += 1
            continue
        if _has_unq_dyn(tokens[i]):
            break
        exe = os.path.basename(tokens[i])
        if exe == "env":
            in_wrapper, i = True, i + 1
            while i < n:
                t = tokens[i]
                if _has_unq_dyn(t):
                    return ["\x1e?\x1f"]
                if t == "--":
                    i += 1
                    break
                if record_env_bypass(t, env_flags) or t == "--ignore-environment":
                    i += 1
                elif t in {"--unset", "--chdir"}:
                    i += 2
                elif t == "--split-string":
                    if i + 1 < n:
                        subs.append(tokens[i + 1])
                    i += 2
                elif t.startswith("--split-string="):
                    subs.append(t.split("=", 1)[1])
                    i += 1
                elif t.startswith("-") and not t.startswith("--") and len(t) > 1:
                    step = 1
                    for idx, ch in enumerate(t[1:], start=1):
                        if ch == "S":
                            if idx + 1 < len(t):
                                subs.append(t[idx + 1 :])
                            elif i + 1 < n:
                                subs.append(tokens[i + 1])
                                step = 2
                            break
                        if ch in {"u", "C", "P"}:
                            step = 2 if idx + 1 == len(t) else 1
                            break
                    i += step
                elif t.startswith("--"):
                    i += 1
                else:
                    break
            continue
        if exe == "command":
            in_wrapper, i = True, i + 1
            while i < n and tokens[i].startswith("-"):
                if _has_unq_dyn(tokens[i]):
                    return ["\x1e?\x1f"]
                if tokens[i] == "--":
                    i += 1
                    break
                if "v" in tokens[i][1:] or "V" in tokens[i][1:]:
                    return []
                i += 1
            continue
        if exe in {"timeout", "gtimeout"}:
            in_wrapper, i = True, i + 1
            while i < n and tokens[i].startswith("-"):
                t = tokens[i]
                if _has_unq_dyn(t):
                    return ["\x1e?\x1f"]
                if t in {"--help", "--version"}:
                    return []
                if t == "--":
                    i += 1
                    break
                if t in TIMEOUT_LONG_VALUE_FLAGS or (
                    not t.startswith("--") and len(t) > 1 and _skip_flag_cluster(t, {"k", "s"})
                ):
                    if i + 1 < n and _has_unq_dyn(tokens[i + 1]):
                        return ["\x1e?\x1f"]
                    i += 2
                else:
                    i += 1
            if i < n and _has_unq_dyn(tokens[i]):
                return ["\x1e?\x1f"]
            i += 1  # skip mandatory <duration> operand
            continue
        if exe in WRAPPER_SPECS:
            short_vals, long_vals, allow_help = WRAPPER_SPECS[exe]
            in_wrapper, i = True, i + 1
            while i < n and tokens[i].startswith("-"):
                t = tokens[i]
                if _has_unq_dyn(t):
                    return ["\x1e?\x1f"]
                if allow_help and t in {"--help", "--version"}:
                    return []
                if t == "--":
                    i += 1
                    break
                if t in long_vals or (
                    not t.startswith("--") and len(t) > 1 and _skip_flag_cluster(t, short_vals)
                ):
                    if i + 1 < n and _has_unq_dyn(tokens[i + 1]):
                        return ["\x1e?\x1f"]
                    i += 2
                else:
                    i += 1
            continue
        if exe in {"builtin", "nohup"}:
            in_wrapper = True
            i += 2 if i + 1 < n and tokens[i + 1] == "--" else 1
            continue
        break
    return tokens[i:]
