#!/usr/bin/env python3
"""Shell control-flow, env-bypass, and launcher unwrapping for PreToolUse hook."""

from __future__ import annotations

import os
import re

SHELL_CONTROL_WORDS = frozenset(
    {"if", "then", "elif", "else", "while", "until", "do", "!", "{", "}", "time", "coproc"}
)
ENV_ASSIGN_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*)=(.*)$", re.DOTALL)
HOOK_BYPASS_ENV_KEYS = frozenset(
    {
        "LEFTHOOK_EXCLUDE",
        "LEFTHOOK_CONFIG",
        "GIT_CONFIG_COUNT",
        "GIT_CONFIG_PARAMETERS",
        "GIT_CONFIG_GLOBAL",
        "GIT_CONFIG_SYSTEM",
        "GIT_CONFIG_NOSYSTEM",
        "GIT_CONFIG",
        "GIT_DIR",
        "GIT_COMMON_DIR",
        "GIT_TEMPLATE_DIR",
    }
)
XARGS_SHORT_VALUE_FLAGS = frozenset({"a", "d", "E", "I", "J", "L", "n", "P", "R", "S", "s"})
XARGS_LONG_VALUE_FLAGS = frozenset(
    {
        "--arg-file",
        "--delimiter",
        "--eof",
        "--replace",
        "--max-lines",
        "--max-args",
        "--max-procs",
        "--max-chars",
        "--process-slot-var",
    }
)
TIMEOUT_LONG_VALUE_FLAGS = frozenset({"--kill-after", "--signal"})
STDBUF_LONG_VALUE_FLAGS = frozenset({"--input", "--output", "--error"})


def record_env_bypass(token: str, env_flags: set[str]) -> bool:
    m = ENV_ASSIGN_RE.match(token)
    if not m:
        return False
    key, val = m.group(1), m.group(2).strip().lower()
    if (
        key in HOOK_BYPASS_ENV_KEYS
        or key.startswith(("GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_"))
        or (key == "LEFTHOOK" and val not in {"1", "true"})
    ):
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


def unwrap_command(tokens: list[str], subs: list[str], env_flags: set[str]) -> list[str]:
    i, n = 0, len(tokens)
    while i < n:
        if tokens[i] in SHELL_CONTROL_WORDS or record_env_bypass(tokens[i], env_flags):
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
                if record_env_bypass(t, env_flags) or t in {"-i", "-0", "--ignore-environment"}:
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
        if exe in {"timeout", "gtimeout"}:
            i += 1
            while i < n and tokens[i].startswith("-"):
                t = tokens[i]
                if t in {"--help", "--version"}:
                    return []
                if t == "--":
                    i += 1
                    break
                if t in TIMEOUT_LONG_VALUE_FLAGS:
                    i += 2
                elif not t.startswith("--") and len(t) > 1 and _skip_flag_cluster(t, {"k", "s"}):
                    i += 2
                else:
                    i += 1
            i += 1  # skip mandatory <duration> operand
            continue
        if exe == "nice":
            i += 1
            while i < n and tokens[i].startswith("-"):
                t = tokens[i]
                if t in {"--help", "--version"}:
                    return []
                if t == "--":
                    i += 1
                    break
                if t in {"-n", "--adjustment"}:
                    i += 2
                else:
                    i += 1
            continue
        if exe in {"stdbuf", "gstdbuf"}:
            i += 1
            while i < n and tokens[i].startswith("-"):
                t = tokens[i]
                if t in {"--help", "--version"}:
                    return []
                if t == "--":
                    i += 1
                    break
                if t in STDBUF_LONG_VALUE_FLAGS:
                    i += 2
                elif not t.startswith("--") and len(t) > 1 and _skip_flag_cluster(t, {"i", "o", "e"}):
                    i += 2
                else:
                    i += 1
            continue
        if exe in {"exec", "xargs", "setsid", "caffeinate"}:
            i += 1
            while i < n and tokens[i].startswith("-"):
                t = tokens[i]
                if t == "--":
                    i += 1
                    break
                if exe == "exec":
                    i += 2 if t == "-a" else 1
                elif exe == "caffeinate":
                    i += 2 if (not t.startswith("--") and len(t) > 1 and _skip_flag_cluster(t, {"t", "w"})) else 1
                elif exe == "xargs" and t in XARGS_LONG_VALUE_FLAGS:
                    i += 2
                elif exe == "xargs" and not t.startswith("--") and len(t) > 1 and t[1] in XARGS_SHORT_VALUE_FLAGS:
                    i += 2 if len(t) == 2 else 1
                else:
                    i += 1
            continue
        if exe in {"builtin", "nohup"}:
            i += 2 if i + 1 < n and tokens[i + 1] == "--" else 1
            continue
        break
    return tokens[i:]
