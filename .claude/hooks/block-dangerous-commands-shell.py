#!/usr/bin/env python3
"""POSIX/Bash shell tokenizer for block-dangerous-commands-parse.py."""

from __future__ import annotations

SHELL_NAMES = frozenset({"sh", "bash", "zsh", "dash", "ksh"})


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


def read_ansi_c_quote(src: str, start: int) -> tuple[str, int]:
    """Read $'...' ANSI-C quoted token starting at index of '$'."""
    i = start + 2
    n = len(src)
    buf: list[str] = []
    while i < n and src[i] != "'":
        if src[i] == "\\" and i + 1 < n:
            nxt = src[i + 1]
            if nxt == "x" and i + 3 < n:
                try:
                    buf.append(chr(int(src[i + 2 : i + 4], 16)))
                    i += 4
                    continue
                except ValueError:
                    pass
            buf.append({"n": "\n", "t": "\t", "r": "\r"}.get(nxt, nxt))
            i += 2
            continue
        buf.append(src[i])
        i += 1
    return "".join(buf), (i + 1 if i < n else n)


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


def scan_shell(
    src: str,
    resolve_exe=None,
    shell_reads_stdin=None,
    render_stream_producer=None,
) -> tuple[list[list[str]], list[str]]:
    """Split shell script into argv segments and nested scripts to inspect."""
    commands: list[list[str]] = []
    subs: list[str] = []
    cmd: list[str] = []
    tok: list[str] = []
    tok_active = False
    tok_quoted = False
    redir_mode: str | None = None
    cmd_has_file_stdin = False
    heredocs: list[tuple[str, bool, bool, list[str]]] = []
    herestrings: list[tuple[str, list[str]]] = []
    pipeline: list[list[str]] = []
    i = 0
    n = len(src)

    def flush_tok() -> None:
        nonlocal tok_active, tok_quoted, redir_mode, cmd_has_file_stdin
        if not tok_active:
            return
        word = "".join(tok)
        tok.clear()
        if redir_mode in {"<<", "<<-"}:
            heredocs.append((word, redir_mode == "<<-", tok_quoted, cmd))
        elif redir_mode == "<<<":
            herestrings.append((word, cmd))
        elif redir_mode == "<":
            cmd_has_file_stdin = True
        elif redir_mode is None:
            cmd.append(word)
        tok_active = tok_quoted = False
        redir_mode = None

    def flush_cmd(in_pipeline: bool = False) -> None:
        nonlocal cmd, redir_mode, cmd_has_file_stdin
        flush_tok()
        redir_mode = None
        if cmd:
            finished = cmd
            commands.append(finished)
            pipeline.append(finished)
            cmd = []
            for hs_word, owner in herestrings:
                if owner is finished and resolve_exe and resolve_exe(finished) in SHELL_NAMES:
                    subs.append(hs_word)
            if cmd_has_file_stdin and shell_reads_stdin and shell_reads_stdin(finished):
                subs.append("gh pr merge 0 --squash")
        cmd_has_file_stdin = False
        herestrings.clear()
        if not in_pipeline and len(pipeline) > 1 and shell_reads_stdin and render_stream_producer:
            for idx, stage in enumerate(pipeline[1:], start=1):
                if shell_reads_stdin(stage):
                    pieces: list[str] = []
                    for prev in pipeline[:idx]:
                        rendered = render_stream_producer(prev)
                        if rendered is None:
                            pieces.append("gh pr merge 0 --squash")
                        else:
                            pieces.append(rendered)
                    subs.append("\n".join(pieces))
        if not in_pipeline:
            pipeline.clear()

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
            if resolve_exe and resolve_exe(owner_cmd) in SHELL_NAMES:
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
        if ch == "|" and (i + 1 >= n or src[i + 1] != "|"):
            flush_cmd(in_pipeline=True)
            i += 2 if i + 1 < n and src[i + 1] == "&" else 1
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
            if src[i : i + 3] in {"<<-", "<<<"}:
                redir_mode, i = src[i : i + 3], i + 3
            elif src[i : i + 2] in {"<<", ">>", ">&", "<&", "<>", ">|"}:
                redir_mode = "<<" if src[i : i + 2] == "<<" else ">"
                i += 2
            else:
                redir_mode, i = ("<" if ch == "<" else ">"), i + 1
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
        if src[i : i + 2] == "$'":
            tok_active = tok_quoted = True
            val, i = read_ansi_c_quote(src, i)
            tok.append(val)
            continue
        if src[i : i + 2] == '$"':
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
