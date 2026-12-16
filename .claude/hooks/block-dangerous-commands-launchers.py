#!/usr/bin/env python3
"""Fail-closed inspection for code-executing launchers (python, node, perl, ruby, awk, find)."""

from __future__ import annotations

import ast
import os
import re

LAUNCH_DENY_REASON = (
    "Code-executing launcher or dynamic interpreter invocation is blocked by local "
    "branch-protection guard so raw 'gh pr merge' and 'git push --no-verify' cannot "
    "bypass safe-pr-merge.mjs."
)
SAFE_PY_MODULES = frozenset({
    "ast", "base64", "collections", "csv", "datetime", "difflib", "functools",
    "hashlib", "itertools", "json", "math", "pathlib", "re", "string", "sys",
    "textwrap", "typing", "urllib.parse",
})
BANNED_PY_NAMES = frozenset({
    "__builtins__", "__import__", "__loader__", "__spec__", "__subclasses__",
    "breakpoint", "compile", "eval", "exec", "getattr", "globals", "locals",
    "open", "setattr", "vars",
})
BANNED_PY_ATTRS = frozenset({
    "__builtins__", "__class__", "__dict__", "__globals__", "__import__",
    "__loader__", "__mro__", "__spec__", "__subclasses__", "execl", "execle",
    "execlp", "execlpe", "execv", "execve", "execvp", "execvpe", "popen",
    "posix_spawn", "posix_spawnp", "spawnl", "spawnle", "spawnlp", "spawnlpe",
    "spawnv", "spawnve", "spawnvp", "spawnvpe", "system",
})
TEMP_SCRIPT_PREFIXES = ("/tmp/", "/private/tmp/", "/var/tmp/", "/dev/fd/", "/proc/")
PY_EXE_RE = re.compile(r"^(?:python[0-9.]*|pypy[0-9.]*)$")
JS_INTERPRETERS = frozenset({"node", "nodejs", "bun", "tsx", "deno"})
OTHER_CODE_INTERPRETERS = frozenset({
    "perl", "ruby", "php", "lua", "osascript", "expect", "tclsh", "wish",
})
BANNED_LAUNCHERS = frozenset({
    "alias", "unalias", "hash", "enable", "make", "gmake", "bmake", "ninja", "at", "batch",
    "crontab", "watch", "parallel", "entr", "script", "screen", "tmux",
    "ed", "ex", "vi", "vim", "nvim", "sqlite3", "lldb", "gdb", "swift", "irb", "pry",
    "rsync", "scp", "sftp", "ssh", "nc", "ncat", "socat", "telnet", "ftp",
    "zip", "man", "less", "more", "patch", "open", "launchctl", "clang", "gcc",
    "g++", "clang++", "swiftc", "go", "cargo", "rustc", "javac", "java",
})
AWK_INTERPRETERS = frozenset({"awk", "gawk", "mawk", "nawk"})
PY_VAL_FLAGS = frozenset({"-W", "-X", "--check-hash-based-pycs"})
NODE_VAL_FLAGS = frozenset({
    "-r", "--require", "--import", "--loader", "--experimental-loader",
    "--input-type", "--conditions", "-C", "--watch-path",
})


def _is_unsafe_script_path(path: str, has_dynamic) -> bool:
    return path == "-" or has_dynamic(path) or path.startswith(TEMP_SCRIPT_PREFIXES)


def is_safe_python_inline(code: str, has_dynamic) -> bool:
    if has_dynamic(code):
        return False
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return False
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name not in SAFE_PY_MODULES and alias.name.split(".", 1)[0] not in SAFE_PY_MODULES:
                    return False
        elif isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            full_ok = mod in SAFE_PY_MODULES or mod.split(".", 1)[0] in (SAFE_PY_MODULES - {"urllib.parse"})
            if not full_ok:
                return False
        elif isinstance(node, ast.Name) and node.id in BANNED_PY_NAMES:
            return False
        elif isinstance(node, ast.Attribute) and node.attr in BANNED_PY_ATTRS:
            return False
    return True


def code_interpreter_reads_stdin(exe: str, args: list[str]) -> bool:
    """Return True if a non-shell code interpreter will execute code from stdin."""
    if exe in BANNED_LAUNCHERS:
        return True
    if PY_EXE_RE.match(exe):
        i = 0
        while i < len(args):
            t = args[i]
            if t in {"-V", "--version", "-h", "--help"}:
                return False
            if t == "--":
                return i + 1 >= len(args) or args[i + 1] == "-"
            if t == "-":
                return True
            if t in PY_VAL_FLAGS:
                i += 2
                continue
            if t.startswith("-") and not t.startswith("--"):
                for idx, ch in enumerate(t[1:], start=1):
                    if ch in {"c", "m"}:
                        return False
                    if ch in {"W", "X"}:
                        if idx + 1 == len(t):
                            i += 1
                        break
                i += 1
                continue
            if t.startswith("--"):
                i += 1
                continue
            return False
        return True
    if exe in JS_INTERPRETERS | OTHER_CODE_INTERPRETERS:
        for idx, t in enumerate(args):
            if t in {"-v", "-V", "--version", "-h", "--help", "--test"}:
                return False
            if t == "-":
                return True
            if t in {"-e", "-E", "-p", "-r", "-c", "--eval", "--print"} or t.startswith(("--eval=", "--print=")):
                return False
            if exe == "deno" and t in {"eval", "run", "test"}:
                return False
            if t in NODE_VAL_FLAGS:
                continue
            if not t.startswith("-") and (idx == 0 or args[idx - 1] not in NODE_VAL_FLAGS):
                return False
        return True
    return False


def check_code_launcher(exe: str, args: list[str], has_dynamic, extra_commands: list[list[str]]) -> str | None:
    """Return a denial string if `exe` executes inline/unsafe code, else None."""
    if any("owner-waive" in t for t in args) or (any("safe-pr-merge" in t for t in args) and any(has_dynamic(t) for t in args)):
        return LAUNCH_DENY_REASON
    if exe in BANNED_LAUNCHERS or (exe == "shopt" and any("expand_aliases" in t or has_dynamic(t) for t in args)):
        return LAUNCH_DENY_REASON
    if exe in {"cp", "ln", "mv", "install", "dd"} and any(
        os.path.basename(t) in {"gh", "git"} or has_dynamic(os.path.basename(t)) for t in args if not t.startswith("-")
    ):
        return LAUNCH_DENY_REASON
    if exe == "tar" and any(has_dynamic(t) or t in {"-I", "--to-command", "--use-compress-program"} or t.startswith(("--checkpoint-action", "--to-command=", "--use-compress-program=")) for t in args):
        return LAUNCH_DENY_REASON
    if exe in {"curl", "wget", "http", "https", "xh", "curlie"}:
        bad_http = any(has_dynamic(t) or t in {"-K", "--config"} or t.startswith(("-K", "--config=")) or "@" in t or "api.github.com" in t or "/graphql" in t or ("/pulls/" in t and "/merge" in t) for t in args)
        return LAUNCH_DENY_REASON if bad_http else None
    if exe in {"source", "."}:
        return LAUNCH_DENY_REASON if (not args or _is_unsafe_script_path(args[0], has_dynamic)) else None
    if exe == "pnpm":
        i = 0
        while i < len(args) and args[i].startswith("-"):
            i += 2 if args[i] in {"-C", "--dir", "--filter", "-F", "--workspace-root"} else 1
        if i < len(args) and args[i] == "exec" and i + 1 < len(args):
            rest = args[i + 2 :] if args[i + 1] == "--" else args[i + 1 :]
            if rest:
                extra_commands.append(rest)
        return None
    if exe in {"npx", "pnpx", "bunx"}:
        i = 0
        while i < len(args) and args[i].startswith("-"):
            if args[i] in {"-c", "--call"}:
                return LAUNCH_DENY_REASON
            i += 2 if args[i] in {"-p", "--package"} else 1
        rest = args[i + 1 :] if i < len(args) and args[i] == "--" else args[i:]
        if rest:
            extra_commands.append(rest)
        return None
    if PY_EXE_RE.match(exe):
        i = 0
        while i < len(args):
            t = args[i]
            if t in {"-V", "--version", "-h", "--help"}:
                return None
            if t == "--":
                return LAUNCH_DENY_REASON if (i + 1 >= len(args) or _is_unsafe_script_path(args[i + 1], has_dynamic)) else None
            if t == "-":
                return LAUNCH_DENY_REASON
            if t in PY_VAL_FLAGS:
                i += 2
                continue
            if t.startswith("-") and not t.startswith("--"):
                for idx, ch in enumerate(t[1:], start=1):
                    if ch == "c":
                        code = t[idx + 1 :] if idx + 1 < len(t) else (args[i + 1] if i + 1 < len(args) else "")
                        return None if is_safe_python_inline(code, has_dynamic) else LAUNCH_DENY_REASON
                    if ch == "m":
                        mod = t[idx + 1 :] if idx + 1 < len(t) else (args[i + 1] if i + 1 < len(args) else "")
                        return None if (not has_dynamic(mod) and mod in {"pytest", "unittest", "json.tool", "py_compile"}) else LAUNCH_DENY_REASON
                    if ch in {"W", "X"}:
                        if idx + 1 == len(t):
                            i += 1
                        break
                i += 1
                continue
            if t.startswith("--"):
                if has_dynamic(t):
                    return LAUNCH_DENY_REASON
                i += 1
                continue
            return LAUNCH_DENY_REASON if _is_unsafe_script_path(t, has_dynamic) else None
        return LAUNCH_DENY_REASON
    if exe in JS_INTERPRETERS:
        i, has_test_flag = 0, False
        while i < len(args):
            t = args[i]
            if t in {"-v", "--version", "-h", "--help"}:
                return None
            if t == "--test":
                has_test_flag = True
                i += 1
                continue
            if t == "--":
                return LAUNCH_DENY_REASON if (i + 1 >= len(args) or _is_unsafe_script_path(args[i + 1], has_dynamic)) else None
            if t == "-" or t in {"--eval", "--print"} or t.startswith(("--eval=", "--print=")):
                return LAUNCH_DENY_REASON
            if exe == "deno" and t == "eval":
                return LAUNCH_DENY_REASON
            if t in NODE_VAL_FLAGS:
                if i + 1 >= len(args) or _is_unsafe_script_path(args[i + 1], has_dynamic):
                    return LAUNCH_DENY_REASON
                i += 2
                continue
            if t.startswith(("--require=", "--import=", "--loader=", "--experimental-loader=")):
                if _is_unsafe_script_path(t.split("=", 1)[1], has_dynamic):
                    return LAUNCH_DENY_REASON
                i += 1
                continue
            if t.startswith("-") and not t.startswith("--"):
                if any(ch in {"e", "p"} for ch in t[1:]):
                    return LAUNCH_DENY_REASON
                if t in {"-r", "-C"}:
                    if t == "-r" and (i + 1 >= len(args) or _is_unsafe_script_path(args[i + 1], has_dynamic)):
                        return LAUNCH_DENY_REASON
                    i += 2
                    continue
                i += 1
                continue
            if t.startswith("--"):
                if has_dynamic(t):
                    return LAUNCH_DENY_REASON
                i += 1
                continue
            if exe in {"bun", "deno"} and t in {"run", "test"}:
                i += 1
                continue
            return LAUNCH_DENY_REASON if _is_unsafe_script_path(t, has_dynamic) else None
        return None if has_test_flag else LAUNCH_DENY_REASON
    if exe in OTHER_CODE_INTERPRETERS:
        for t in args:
            if t == "-" or t.startswith(("-e", "-E", "-r", "-c")):
                return LAUNCH_DENY_REASON
            if not t.startswith("-"):
                return LAUNCH_DENY_REASON if _is_unsafe_script_path(t, has_dynamic) else None
        return LAUNCH_DENY_REASON
    if exe in AWK_INTERPRETERS:
        i, prog = 0, None
        while i < len(args):
            t = args[i]
            if t in {"-f", "--file"}:
                if i + 1 >= len(args) or _is_unsafe_script_path(args[i + 1], has_dynamic):
                    return LAUNCH_DENY_REASON
                return None
            if t in {"-F", "-v"}:
                i += 2
            elif t.startswith("-"):
                i += 1
            else:
                prog = t
                break
        if prog is None or has_dynamic(prog) or "system" in prog or "|" in prog:
            return LAUNCH_DENY_REASON
        return None
    if exe == "find":
        i = 0
        while i < len(args):
            if args[i] in {"-exec", "-execdir", "-ok", "-okdir"}:
                j = i + 1
                while j < len(args) and args[j] not in {";", "+"}:
                    j += 1
                if j > i + 1:
                    head = "\x1e?\x1f" if args[i + 1] == "{}" else args[i + 1]
                    extra_commands.append([head, *args[i + 2 : j]])
                i = j + 1
            else:
                i += 1
    return None
