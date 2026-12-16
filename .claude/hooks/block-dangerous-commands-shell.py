#!/usr/bin/env python3
"""POSIX-like shell tokenizer for block-dangerous-commands-parse.py."""

from __future__ import annotations

import os
import re

SHELL_NAMES = frozenset({"sh", "bash", "zsh", "dash", "ksh"})
ENV_ASSIGN_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")


def read_dollar_paren(src: str, start: int) -> tuple[str, int]:
    """Read balanced $(...) starting at index of '$'."""
    i = start + 2
    n = len(src)
    depth = 1
    while i < n and depth > 0:
        ch = src[i]
        if ch == "\\":
            i += 2
            continue
        if ch == "'":
            end = src.find("'", i + 1)
            i = n if end == -1 else end + 1
            continue
        if ch == '"':
            i += 1
            while i < n and src[i] != '"':
                i += 2 if src[i] == "\\" else 1
            i += 1
            continue
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return src[start + 2 : i], i + 1
        i += 1
    return src[start + 2 :], n


def read_backtick(src: str, start: int) -> tuple[str, int]:
    """Read `...` command substitution starting at index of '`'."""
    i = start + 1
    n = len(src)
    buf: list[str] = []
    while i < n:
        ch = src[i]
        if ch == "\\" and i + 1 < n and src[i + 1] in {"\\", "`", "$"}:
            buf.append(src[i + 1])
            i += 2
            continue
        if ch == "`":
            return "".join(buf), i + 1
        buf.append(ch)
        i += 1
    return "".join(buf), n


def scan_substitutions_only(src: str) -> list[str]:
    """Extract $(...) and `...` substitutions inside an unquoted heredoc body."""
    subs: list[str] = []
    i = 0
    n = len(src)
    while i < n:
        if src[i] == "\\" and i + 1 < n:
            i += 2
        elif src[i : i + 2] == "$(":
            inner, i = read_dollar_paren(src, i)
            subs.append(inner)
        elif src[i] == "`":
            inner, i = read_backtick(src, i)
            subs.append(inner)
        else:
            i += 1
    return subs


def unwrap_command(tokens: list[str], subs: list[str]) -> list[str]:
    """Strip leading env assignments and wrapper utilities (env, command, etc.)."""
    i = 0
    n = len(tokens)
    while i < n:
        while i < n and ENV_ASSIGN_RE.match(tokens[i]):
            i += 1
        if i >= n:
            return []
        exe = os.path.basename(tokens[i])
        if exe == "env":
            i += 1
            while i < n:
                t = tokens[i]
                if t == "--":
                    i += 1
                    break
                if ENV_ASSIGN_RE.match(t) or t in {"-i", "-0", "--ignore-environment"}:
                    i += 1
                elif t in {"-u", "--unset", "-C", "--chdir"}:
                    i += 2
                elif t in {"-S", "--split-string"}:
                    if i + 1 < n:
                        subs.append(tokens[i + 1])
                    i += 2
                elif t.startswith(("--unset=", "--chdir=")):
                    i += 1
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
        if exe in {"builtin", "nohup", "time"}:
            i += 1
            if i < n and tokens[i] == "--":
                i += 1
            continue
        break
    return tokens[i:]


def _command_executable(tokens: list[str]) -> str:
    stripped = unwrap_command(tokens, [])
    return os.path.basename(stripped[0]) if stripped else ""


def scan_shell(src: str) -> tuple[list[list[str]], list[str]]:
    """Split shell script into argv segments and nested scripts to inspect."""
    commands: list[list[str]] = []
    subs: list[str] = []
    cmd: list[str] = []
    tok: list[str] = []
    tok_active = False
    tok_quoted = False
    redir_mode: str | None = None
    heredocs: list[tuple[str, bool, bool, list[str]]] = []
    i = 0
    n = len(src)

    def flush_tok() -> None:
        nonlocal tok_active, tok_quoted, redir_mode
        if not tok_active:
            return
        word = "".join(tok)
        tok.clear()
        if redir_mode in {"<<", "<<-"}:
            heredocs.append((word, redir_mode == "<<-", tok_quoted, cmd))
        elif redir_mode is None:
            cmd.append(word)
        tok_active = False
        tok_quoted = False
        redir_mode = None

    def flush_cmd() -> None:
        nonlocal cmd, redir_mode
        flush_tok()
        redir_mode = None
        if cmd:
            commands.append(cmd)
            cmd = []

    def consume_heredocs(idx: int) -> int:
        while heredocs:
            delim, strip_tabs, quoted, owner_cmd = heredocs.pop(0)
            body_lines: list[str] = []
            while idx < n:
                nl = src.find("\n", idx)
                line = src[idx:] if nl == -1 else src[idx:nl]
                idx = n if nl == -1 else nl + 1
                candidate = line.lstrip("\t") if strip_tabs else line
                if candidate.rstrip("\r") == delim:
                    break
                body_lines.append(line)
            body = "\n".join(body_lines)
            if not quoted:
                subs.extend(scan_substitutions_only(body))
            if _command_executable(owner_cmd) in SHELL_NAMES:
                subs.append(body)
        return idx

    while i < n:
        ch = src[i]
        if ch in {" ", "\t"}:
            flush_tok()
            i += 1
            continue
        if not tok_active and ch == "#":
            nl = src.find("\n", i)
            i = n if nl == -1 else nl
            continue
        if ch in {"\n", "\r"}:
            flush_cmd()
            i += 1
            if ch == "\n" and heredocs:
                i = consume_heredocs(i)
            continue
        if ch == "&" and i + 1 < n and src[i + 1] == ">":
            flush_tok()
            i += 3 if src[i + 1 : i + 3] == ">>" else 2
            redir_mode = ">"
            continue
        if ch in {";", "&", "|", "(", ")"}:
            flush_cmd()
            i += 1
            continue
        if ch in {">", "<"}:
            if tok_active and not tok_quoted and "".join(tok).isdigit():
                tok.clear()
                tok_active = False
            else:
                flush_tok()
            if src[i : i + 3] == "<<-":
                redir_mode, i = "<<-", i + 3
            elif src[i : i + 2] in {"<<", ">>", ">&", "<&", "<>", ">|"}:
                redir_mode = "<<" if src[i : i + 2] == "<<" else ">"
                i += 2
            else:
                redir_mode, i = ">", i + 1
            continue
        if ch == "\\":
            if i + 1 < n and src[i + 1] == "\n":
                i += 2
                continue
            tok_active = tok_quoted = True
            if i + 1 < n:
                tok.append(src[i + 1])
                i += 2
            else:
                i += 1
            continue
        if ch == "'":
            tok_active = tok_quoted = True
            end = src.find("'", i + 1)
            tok.append(src[i + 1 :] if end == -1 else src[i + 1 : end])
            i = n if end == -1 else end + 1
            continue
        if ch == '"':
            tok_active = tok_quoted = True
            i += 1
            while i < n and src[i] != '"':
                if src[i] == "\\" and i + 1 < n:
                    if src[i + 1] != "\n":
                        tok.append(src[i + 1])
                    i += 2
                elif src[i : i + 2] == "$(":
                    inner, i = read_dollar_paren(src, i)
                    subs.append(inner)
                    tok.append("$()")
                elif src[i] == "`":
                    inner, i = read_backtick(src, i)
                    subs.append(inner)
                    tok.append("``")
                else:
                    tok.append(src[i])
                    i += 1
            i += 1
            continue
        if src[i : i + 2] == "$(":
            tok_active = True
            inner, i = read_dollar_paren(src, i)
            subs.append(inner)
            tok.append("$()")
            continue
        if ch == "`":
            tok_active = True
            inner, i = read_backtick(src, i)
            subs.append(inner)
            tok.append("``")
            continue
        tok_active = True
        tok.append(ch)
        i += 1

    flush_cmd()
    return commands, subs
