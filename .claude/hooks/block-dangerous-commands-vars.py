#!/usr/bin/env python3
"""Expansion markers, ANSI-C quotes, and dynamic-token guards for PreToolUse hook."""

from __future__ import annotations

import re

EXP_OPEN = "\x1e"
EXP_CLOSE = "\x1f"
GLOB_MARK = "\x1d"
LBRACK_MARK = "\x1c"
EXP_TOKEN_RE = re.compile(r"\x1e(\"?)([A-Za-z_][A-Za-z0-9_]*|\?)\x1f")
UNQUOTED_EXP_RE = re.compile(r"\x1e(?![\"])(?:[A-Za-z_][A-Za-z0-9_]*|\?)\x1f")
SHELL_KEYWORDS = frozenset(
    {"for", "select", "case", "in", "esac", "fi", "done", "[[", "]]"}
)
ANSI_SIMPLE_ESCAPES = {
    "a": "\a", "b": "\b", "e": "\x1b", "E": "\x1b", "f": "\f",
    "n": "\n", "r": "\r", "t": "\t", "v": "\v", "\\": "\\",
    "'": "'", '"': '"', "?": "?",
}


def has_dynamic(text: str) -> bool:
    return EXP_OPEN in text or GLOB_MARK in text


def has_unquoted_dynamic(text: str) -> bool:
    return GLOB_MARK in text or bool(UNQUOTED_EXP_RE.search(text))


def strip_markers(text: str) -> str:
    return EXP_TOKEN_RE.sub("", text).replace(GLOB_MARK, "")


def finalize_word_globs(word: str) -> str:
    if LBRACK_MARK not in word:
        return word
    pos = word.find(LBRACK_MARK)
    if "]" in word[pos + 2 :]:
        return word.replace(LBRACK_MARK, GLOB_MARK)
    return word.replace(LBRACK_MARK, "")


def read_ansi_c_quote(src: str, start: int) -> tuple[str, int]:
    """Read $'...' ANSI-C quoted token starting at index of '$', truncating at NUL."""
    i, n, buf, nul_seen = start + 2, len(src), [], False
    while i < n and src[i] != "'":
        if src[i] != "\\" or i + 1 >= n:
            if not nul_seen:
                buf.append(src[i])
            i += 1
            continue
        nxt = src[i + 1]
        ch: str | None = None
        step = 2
        if nxt in {"x", "u", "U"}:
            width = {"x": 2, "u": 4, "U": 8}[nxt]
            m = re.match(rf"[0-9a-fA-F]{{1,{width}}}", src[i + 2 :])
            if m:
                cp = int(m.group(0), 16)
                ch = chr(cp) if cp <= 0x10FFFF else f"{GLOB_MARK}?"
                step = 2 + len(m.group(0))
        elif nxt in "01234567":
            m_oct = re.match(r"[0-7]{1,3}", src[i + 1 :])
            if m_oct:
                ch = chr(int(m_oct.group(0), 8) & 0xFF)
                step = 1 + len(m_oct.group(0))
        elif nxt == "c" and i + 2 < n:
            ch = chr(ord(src[i + 2]) & 0x1F)
            step = 3
        if ch is None:
            ch = ANSI_SIMPLE_ESCAPES.get(nxt, f"{GLOB_MARK}{nxt}")
        if ch == "\x00":
            nul_seen = True
        elif not nul_seen:
            buf.append(ch)
        i += step
    return "".join(buf), (i + 1 if i < n else n)


def read_dollar_paren(src: str, start: int) -> tuple[str, int]:
    """Read balanced $(...) starting at index of '$'."""
    i, n, depth = start + 2, len(src), 1
    while i < n and depth > 0:
        ch = src[i]
        if ch == "\\":
            i += 2
        elif ch == "'":
            end = src.find("'", i + 1)
            i = n if end == -1 else end + 1
        elif ch == '"':
            i += 1
            while i < n and src[i] != '"':
                i += 2 if src[i] == "\\" else 1
            i += 1
        else:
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
    i, n, buf = start + 1, len(src), []
    while i < n:
        if src[i] == "\\" and i + 1 < n and src[i + 1] in {"\\", "`", "$"}:
            buf.append(src[i + 1])
            i += 2
        elif src[i] == "`":
            return "".join(buf), i + 1
        else:
            buf.append(src[i])
            i += 1
    return "".join(buf), n


def read_dollar_expansion(
    src: str, start: int, subs: list[str], in_dquote: bool
) -> tuple[str, int]:
    """Read $var, ${...}, or $(...) starting at '$'."""
    n, q = len(src), ('"' if in_dquote else "")
    if src[start : start + 2] == "$(":
        inner, nxt = read_dollar_paren(src, start)
        subs.append(inner)
        return f"{EXP_OPEN}{q}?{EXP_CLOSE}", nxt
    if src[start : start + 2] == "${":
        i, depth = start + 2, 1
        while i < n and depth > 0:
            c = src[i]
            if c == "\\":
                i += 2
            elif src[i : i + 2] == "$(":
                sub_s, i = read_dollar_paren(src, i)
                subs.append(sub_s)
            elif c == "`":
                sub_s, i = read_backtick(src, i)
                subs.append(sub_s)
            else:
                if c == "{":
                    depth += 1
                elif c == "}":
                    depth -= 1
                    if depth == 0:
                        return f"{EXP_OPEN}{q}?{EXP_CLOSE}", i + 1
                i += 1
        return f"{EXP_OPEN}{q}?{EXP_CLOSE}", n
    m = re.match(r"[A-Za-z_][A-Za-z0-9_]*", src[start + 1 :])
    if m:
        return f"{EXP_OPEN}{q}{m.group(0)}{EXP_CLOSE}", start + 1 + len(m.group(0))
    if start + 1 < n and src[start + 1] in "0123456789@*#?$!-":
        return f"{EXP_OPEN}{q}?{EXP_CLOSE}", start + 2
    return "$", start + 1


def gh_api_is_write_request(args: list[str]) -> bool:
    """Return True if `gh api` uses a non-GET/HEAD method or implicit POST fields/input."""
    api_short_vals = {"F", "H", "q", "X", "p", "f", "t"}
    explicit_method: str | None = None
    has_body_param = False
    i = 0
    while i < len(args):
        t = args[i]
        if t == "--":
            break
        if t in {"--input", "--field", "--raw-field"} or t.startswith(("--input=", "--field=", "--raw-field=")):
            has_body_param = True
            if t in {"--input", "--field", "--raw-field"}:
                i += 1
        elif t == "--method" and i + 1 < len(args):
            explicit_method = args[i + 1]
            i += 1
        elif t.startswith("--method="):
            explicit_method = t.split("=", 1)[1]
        elif t.startswith("-") and not t.startswith("--") and len(t) > 1:
            for idx, ch in enumerate(t[1:], start=1):
                if ch in api_short_vals:
                    att = t[idx + 1 :] if idx + 1 < len(t) else (args[i + 1] if i + 1 < len(args) else "")
                    if ch == "X":
                        explicit_method = att
                    elif ch in {"F", "f"}:
                        has_body_param = True
                    if idx + 1 == len(t):
                        i += 1
                    break
        i += 1
    if explicit_method is not None:
        return has_dynamic(explicit_method) or explicit_method.upper() not in {"GET", "HEAD"}
    return has_body_param


def gh_api_has_unsafe_payload(args: list[str], is_graphql: bool) -> bool:
    """Return True if `gh api` uses external/dynamic fields unsafe for graphql."""
    api_short_vals = {"F", "H", "q", "X", "p", "f", "t"}
    i = 0
    while i < len(args):
        t = args[i]
        if t == "--":
            break
        if t == "--input" or t.startswith("--input=") or (t.startswith("-") and has_dynamic(t.split("=", 1)[0])):
            return True
        val, is_typed = None, False
        if t in {"--field", "--raw-field"} and i + 1 < len(args):
            val, is_typed, i = args[i + 1], (t == "--field"), i + 1
        elif t.startswith(("--field=", "--raw-field=")):
            val, is_typed = t.split("=", 1)[1], t.startswith("--field=")
        elif t.startswith("-") and not t.startswith("--") and len(t) > 1:
            for idx, ch in enumerate(t[1:], start=1):
                if ch in api_short_vals:
                    att = t[idx + 1 :] if idx + 1 < len(t) else (args[i + 1] if i + 1 < len(args) else "")
                    if ch in {"F", "f"}:
                        val, is_typed = att, (ch == "F")
                    if idx + 1 == len(t):
                        i += 1
                    break
        if val is not None:
            if is_typed and ("=" not in val or val.split("=", 1)[1].startswith("@") or has_dynamic(val)):
                return True
            if is_graphql and has_dynamic(val):
                k, sep, _ = val.partition("=")
                if not sep or has_dynamic(k) or k == "query":
                    return True
        i += 1
    return False


BANNED_GIT_CFG = (
    "core.hookspath", "core.sshcommand", "core.askpass", "core.pager",
    "core.editor", "credential.helper", "diff.external", "sequence.editor",
)


def is_dangerous_git_cfg(cfg: str) -> bool:
    if has_dynamic(cfg):
        return True
    low = cfg.strip().lower()
    if low.startswith("--config-env="):
        low = low.split("=", 1)[1].strip()
    return low.startswith("alias.") or any(k in low for k in BANNED_GIT_CFG)


def is_dangerous_git_subcmd(sub: str, rest_git: list[str]) -> bool:
    if sub == "config":
        ro = {"--get", "--get-all", "--get-regexp", "--get-urlmatch", "--list", "-l"}
        return not any(t in ro for t in rest_git) and any(
            has_dynamic(t) or (not t.startswith("-") and is_dangerous_git_cfg(t)) for t in rest_git
        )
    if sub in {"difftool", "mergetool", "filter-branch", "instaweb", "web--browse", "send-email"}:
        return True
    if (sub == "bisect" and "run" in rest_git) or (sub == "submodule" and "foreach" in rest_git):
        return True
    if sub == "help" and any(t in {"-w", "--web"} for t in rest_git):
        return True
    return sub == "rebase" and any(
        t == "--exec" or t.startswith("--exec=") or (t.startswith("-") and not t.startswith("--") and "x" in t[1:])
        for t in rest_git
    )


def unescape_c(text: str) -> str:
    out: list[str] = []
    i, n = 0, len(text)
    while i < n:
        if text[i] != "\\" or i + 1 >= n:
            out.append(text[i])
            i += 1
            continue
        nxt = text[i + 1]
        if nxt in {"x", "u", "U"} and i + 2 < n:
            width = {"x": 2, "u": 4, "U": 8}[nxt]
            m = re.match(rf"[0-9a-fA-F]{{1,{width}}}", text[i + 2 :])
            if m:
                cp = int(m.group(0), 16)
                out.append(chr(cp) if cp <= 0x10FFFF else "\ufffd")
                i += 2 + len(m.group(0))
                continue
        m_oct = re.match(r"0?[0-7]{1,3}", text[i + 1 :])
        if m_oct and nxt in "01234567":
            out.append(chr(int(m_oct.group(0), 8) & 0xFF))
            i += 1 + len(m_oct.group(0))
            continue
        out.append({"n": "\n", "r": "\r", "t": "\t", "\\": "\\"}.get(nxt, nxt))
        i += 2
    return "".join(out)
