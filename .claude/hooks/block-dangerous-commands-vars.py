#!/usr/bin/env python3
"""Variable tracking, expansion, and dynamic-token guards for PreToolUse hook."""

from __future__ import annotations

import re

EXP_OPEN = "\x1e"
EXP_CLOSE = "\x1f"
GLOB_MARK = "\x1d"
ASSIGN_SPLIT_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*)(\+?=)(.*)$", re.DOTALL)
EXP_TOKEN_RE = re.compile(r"\x1e(\"?)([A-Za-z_][A-Za-z0-9_]*|\?)\x1f")
SHELL_KEYWORDS = frozenset(
    {"for", "select", "case", "in", "esac", "fi", "done", "[[", "]]"}
)
ANSI_SIMPLE_ESCAPES = {
    "a": "\a", "b": "\b", "e": "\x1b", "E": "\x1b", "f": "\f",
    "n": "\n", "r": "\r", "t": "\t", "v": "\v", "\\": "\\",
    "'": "'", '"': '"', "?": "?",
}


def read_ansi_c_quote(src: str, start: int) -> tuple[str, int]:
    """Read $'...' ANSI-C quoted token starting at index of '$'."""
    i, n, buf = start + 2, len(src), []
    while i < n and src[i] != "'":
        if src[i] != "\\" or i + 1 >= n:
            buf.append(src[i])
            i += 1
            continue
        nxt = src[i + 1]
        if nxt in {"x", "u", "U"}:
            width = {"x": 2, "u": 4, "U": 8}[nxt]
            m = re.match(rf"[0-9a-fA-F]{{1,{width}}}", src[i + 2 :])
            if m:
                cp = int(m.group(0), 16)
                buf.append(chr(cp) if cp <= 0x10FFFF else f"{GLOB_MARK}?")
                i += 2 + len(m.group(0))
                continue
        if nxt in "01234567":
            m_oct = re.match(r"[0-7]{1,3}", src[i + 1 :])
            if m_oct:
                buf.append(chr(int(m_oct.group(0), 8) & 0xFF))
                i += 1 + len(m_oct.group(0))
                continue
        if nxt == "c" and i + 2 < n:
            buf.append(chr(ord(src[i + 2]) & 0x1F))
            i += 3
            continue
        if nxt in ANSI_SIMPLE_ESCAPES:
            buf.append(ANSI_SIMPLE_ESCAPES[nxt])
        else:
            buf.append(f"{GLOB_MARK}{nxt}")
        i += 2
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
        return f"{EXP_OPEN}?{EXP_CLOSE}", nxt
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
                        body = src[start + 2 : i]
                        tag = f"{q}{body}" if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", body) else "?"
                        return f"{EXP_OPEN}{tag}{EXP_CLOSE}", i + 1
                i += 1
        return f"{EXP_OPEN}?{EXP_CLOSE}", n
    m = re.match(r"[A-Za-z_][A-Za-z0-9_]*", src[start + 1 :])
    if m:
        return f"{EXP_OPEN}{q}{m.group(0)}{EXP_CLOSE}", start + 1 + len(m.group(0))
    if start + 1 < n and src[start + 1] in "0123456789@*#?$!-":
        return f"{EXP_OPEN}?{EXP_CLOSE}", start + 2
    return "$", start + 1


def has_dynamic(text: str) -> bool:
    return EXP_OPEN in text or GLOB_MARK in text


def strip_markers(text: str) -> str:
    return EXP_TOKEN_RE.sub("", text).replace(GLOB_MARK, "")


def expand_one_value(raw: str, var_env: dict[str, str | None]) -> tuple[str, bool, bool]:
    """Expand known variables in `raw`; return (expanded, had_unquoted, unresolved)."""
    had_unquoted = False
    unresolved = False

    def _repl(m: re.Match[str]) -> str:
        nonlocal had_unquoted, unresolved
        quoted_flag, name = m.group(1), m.group(2)
        if not quoted_flag:
            had_unquoted = True
        if name == "?" or name not in var_env or var_env[name] is None:
            unresolved = True
            return f"{EXP_OPEN}?{EXP_CLOSE}"
        return var_env[name] or ""

    out = EXP_TOKEN_RE.sub(_repl, raw)
    return out, had_unquoted, (unresolved or GLOB_MARK in out)


def expand_tokens(
    raw_tokens: list[str], var_env: dict[str, str | None]
) -> list[str]:
    """Expand variable references across command tokens, word-splitting unquoted ones."""
    expanded: list[str] = []
    at_cmd_prefix = True
    for tok in raw_tokens:
        assign = ASSIGN_SPLIT_RE.match(tok) if at_cmd_prefix else None
        if assign:
            name, op, rhs = assign.group(1), assign.group(2), assign.group(3)
            val, _, _ = expand_one_value(rhs, var_env)
            expanded.append(f"{name}{op}{val}")
            continue
        at_cmd_prefix = False
        if EXP_OPEN not in tok:
            expanded.append(tok)
            continue
        val, had_unquoted, unresolved = expand_one_value(tok, var_env)
        if had_unquoted and not unresolved:
            expanded.extend(val.split())
        else:
            expanded.append(val)
    return expanded


def apply_assignment(
    token: str, target_env: dict[str, str | None]
) -> bool:
    m = ASSIGN_SPLIT_RE.match(token)
    if not m:
        return False
    name, op, rhs = m.group(1), m.group(2), m.group(3)
    if has_dynamic(rhs):
        target_env[name] = None
    elif op == "+=":
        prev = target_env.get(name, "")
        target_env[name] = None if prev is None else (prev + rhs)
    else:
        target_env[name] = rhs
    return True


def update_command_vars(
    raw_expanded: list[str],
    unwrapped: list[str],
    script_vars: dict[str, str | None],
) -> dict[str, str | None]:
    """Update script_vars for standalone/declaration assignments; return cmd_vars."""
    prefix_vars: dict[str, str | None] = dict(script_vars)
    i = 0
    while i < len(raw_expanded) and apply_assignment(raw_expanded[i], prefix_vars):
        i += 1
    if not unwrapped:
        script_vars.update(prefix_vars)
        return dict(script_vars)
    head = strip_markers(unwrapped[0]).rsplit("/", 1)[-1]
    if head in {"export", "declare", "typeset", "local", "readonly"}:
        nameref = any(
            t.startswith("-") and not t.startswith("--") and "n" in t[1:]
            for t in unwrapped[1:]
        )
        for tok in unwrapped[1:]:
            if tok.startswith("-"):
                continue
            if nameref and "=" in tok:
                lhs = tok.split("=", 1)[0].rstrip("+")
                script_vars[strip_markers(lhs)] = None
            elif not apply_assignment(tok, script_vars) and head == "local":
                script_vars.setdefault(strip_markers(tok), "")
        return dict(script_vars)
    if head in {"for", "select"} and len(unwrapped) >= 2:
        script_vars[strip_markers(unwrapped[1])] = None
    elif head == "read":
        names = [strip_markers(t) for t in unwrapped[1:] if not t.startswith("-")]
        for v in names or ["REPLY"]:
            script_vars[v] = None
    elif head == "unset":
        for t in unwrapped[1:]:
            if not t.startswith("-"):
                script_vars.pop(strip_markers(t), None)
    return prefix_vars


def gh_api_has_put_method(args: list[str]) -> bool:
    for idx, t in enumerate(args):
        if t in {"-X", "--method"} and idx + 1 < len(args):
            if has_dynamic(args[idx + 1]) or args[idx + 1].upper() == "PUT":
                return True
        if (t.startswith("-X") and (has_dynamic(t[2:]) or t[2:].upper() == "PUT")) or (
            t.startswith("--method=") and (has_dynamic(t) or t.split("=", 1)[1].upper() == "PUT")
        ):
            return True
    return False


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
