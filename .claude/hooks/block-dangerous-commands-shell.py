#!/usr/bin/env python3
"""POSIX/Bash shell tokenizer for block-dangerous-commands-parse.py."""

from __future__ import annotations

import importlib.util
import os

_DIR = os.path.dirname(os.path.abspath(__file__))
_SPEC = importlib.util.spec_from_file_location("bdc_vars", os.path.join(_DIR, "block-dangerous-commands-vars.py"))
assert _SPEC and _SPEC.loader
_VARS = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_VARS)
read_ansi_c_quote = _VARS.read_ansi_c_quote
read_dollar_expansion = _VARS.read_dollar_expansion
finalize_word_globs = _VARS.finalize_word_globs

SHELL_NAMES = frozenset({"sh", "bash", "zsh", "dash", "ksh"})
EXP_OPEN, EXP_CLOSE, GLOB_MARK, LBRACK_MARK = "\x1e", "\x1f", "\x1d", "\x1c"


def scan_substitutions_only(src: str) -> list[str]:
    """Extract $(...) and `...` substitutions inside an unquoted heredoc body."""
    subs: list[str] = []
    i, n = 0, len(src)
    while i < n:
        if src[i] == "\\" and i + 1 < n:
            i += 2
        elif src[i : i + 2] == "$(":
            inner, i = _VARS.read_dollar_paren(src, i)
            subs.append(inner)
        elif src[i] == "`":
            inner, i = _VARS.read_backtick(src, i)
            subs.append(inner)
        else:
            i += 1
    return subs


def scan_shell(
    src: str,
    resolve_exe=None,
    shell_reads_stdin=None,
    code_reads_stdin=None,
    render_stream_producer=None,
) -> tuple[list[list[str]], list[str]]:
    """Split shell script into argv segments and nested scripts to inspect."""
    src = (
        src.replace(EXP_OPEN, "")
        .replace(EXP_CLOSE, "")
        .replace(GLOB_MARK, "")
        .replace(LBRACK_MARK, "")
    )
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
    case_depth, case_pat, awaiting_pipe = 0, False, False
    i = 0
    n = len(src)

    def flush_tok() -> None:
        nonlocal tok_active, tok_quoted, redir_mode, cmd_has_file_stdin, case_depth, case_pat, awaiting_pipe
        if not tok_active:
            return
        word = finalize_word_globs("".join(tok))
        tok.clear()
        if redir_mode in {"<<", "<<-"}:
            heredocs.append((word, redir_mode == "<<-", tok_quoted, cmd))
        elif redir_mode == "<<<":
            herestrings.append((word, cmd))
        elif redir_mode == "<":
            cmd_has_file_stdin = True
        elif redir_mode is None:
            if case_depth > 0 and not cmd and word == "esac":
                case_depth -= 1
                case_pat = False
            cmd.append(word)
            awaiting_pipe = False
        tok_active = tok_quoted = False
        redir_mode = None
        if len(cmd) == 3 and cmd[0] == "case" and cmd[2] == "in":
            commands.append(list(cmd))
            cmd.clear()
            case_depth += 1
            case_pat = True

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
                if owner is finished:
                    if resolve_exe and resolve_exe(finished) in SHELL_NAMES:
                        subs.append("gh pr merge 0 --squash" if EXP_OPEN in hs_word or GLOB_MARK in hs_word else hs_word)
                    elif code_reads_stdin and code_reads_stdin(finished):
                        subs.append("gh pr merge 0 --squash")
            if cmd_has_file_stdin and (
                (shell_reads_stdin and shell_reads_stdin(finished))
                or (code_reads_stdin and code_reads_stdin(finished))
                or (resolve_exe and not resolve_exe(finished) and any(os.path.basename(w) == "exec" for w in finished))
            ):
                subs.append("gh pr merge 0 --squash")
        cmd_has_file_stdin = False
        herestrings.clear()
        if not in_pipeline and len(pipeline) > 1:
            for idx, stage in enumerate(pipeline[1:], start=1):
                if code_reads_stdin and code_reads_stdin(stage):
                    subs.append("gh pr merge 0 --squash")
                elif shell_reads_stdin and render_stream_producer and shell_reads_stdin(stage):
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
            elif code_reads_stdin and code_reads_stdin(owner_cmd):
                subs.append("gh pr merge 0 --squash")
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
            flush_cmd(in_pipeline=awaiting_pipe)
            i += 1
            if ch == "\n" and heredocs:
                i = consume_heredocs(i)
            continue
        if ch == "&" and i + 1 < n and src[i + 1] == ">":
            flush_tok()
            i += 3 if src[i + 1 : i + 3] == ">>" else 2
            redir_mode = ">"
            continue
        if case_depth > 0 and src[i : i + 2] in {";;", ";&"}:
            awaiting_pipe = False
            flush_cmd()
            i += 3 if src[i : i + 3] == ";;&" else 2
            case_pat = True
            continue
        if case_pat and ch in {"|", "(", ")"}:
            flush_tok()
            cmd.clear()
            if ch == ")":
                case_pat = False
            i += 1
            continue
        if ch == "|" and (i + 1 >= n or src[i + 1] != "|"):
            flush_tok()
            if not cmd and not pipeline:
                pipeline.append([f"{EXP_OPEN}?{EXP_CLOSE}"])
            flush_cmd(in_pipeline=True)
            awaiting_pipe = True
            i += 2 if i + 1 < n and src[i + 1] == "&" else 1
            continue
        if ch in {";", "&", "|", "(", ")"}:
            awaiting_pipe = False
            flush_cmd()
            i += 1
            continue
        if ch in {">", "<"} and i + 1 < n and src[i + 1] == "(":
            tok_active = True
            inner, i = _VARS.read_dollar_paren(src, i)
            subs.append(inner)
            tok.append(f"{EXP_OPEN}?{EXP_CLOSE}")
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
                op2 = src[i : i + 2]
                redir_mode = "<<" if op2 == "<<" else ("<" if op2 in {"<>", "<&"} else ">")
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
                elif src[i] == "$":
                    piece, i = read_dollar_expansion(src, i, subs, True)
                    tok.append(piece)
                elif src[i] == "`":
                    inner, i = _VARS.read_backtick(src, i)
                    subs.append(inner)
                    tok.append(f'{EXP_OPEN}"?{EXP_CLOSE}')
                else:
                    tok.append(src[i])
                    i += 1
            i += 1
            continue
        if ch == "$":
            tok_active = True
            piece, i = read_dollar_expansion(src, i, subs, False)
            tok.append(piece)
            continue
        if ch == "`":
            tok_active = True
            inner, i = _VARS.read_backtick(src, i)
            subs.append(inner)
            tok.append(f"{EXP_OPEN}?{EXP_CLOSE}")
            continue
        tok_active = True
        if ch in {"*", "?"}:
            tok.append(f"{GLOB_MARK}{ch}")
        elif ch == "[":
            tok.append(f"{LBRACK_MARK}[")
        else:
            tok.append(ch)
        i += 1

    flush_cmd()
    return commands, subs
