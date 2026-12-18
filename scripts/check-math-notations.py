#!/usr/bin/env python3
"""Lint Markdown sources and compiled Jekyll HTML for unrendered LaTeX math.

Why this exists:
- GitHub Pages uses Kramdown, which only parses double-dollar `$$...$$` for
  both inline (`\\(...\\)`) and display (`\\[...\\]`) math.
- Single-dollar `$...$` is intentionally disabled in KaTeX auto-render so USD
  currency figures (`$300-$600/month`) never collide with math rendering.
- Therefore, any single-dollar `$...$` math or stray TeX command outside
  `$$...$$` renders literally in readers' browsers (or gets mangled by
  Kramdown `_..._` emphasis).
"""

from __future__ import annotations

import argparse
import glob
import os
import re
import sys
from pathlib import Path

SOURCE_GLOBS = [
    "_posts/*.md",
    "start/**/*.md",
    "topics/**/*.md",
    "series/**/*.md",
    "checklists/**/*.md",
    "index.md",
    "about.md",
]

LATEX_CMD_RE = re.compile(
    r"\\(?:"
    r"rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftarrow|Leftrightarrow|"
    r"xrightarrow|xleftarrow|mapsto|to\b|"
    r"ge|le|geq|leq|neq|approx|sim|equiv|cong|propto|pm|mp|times|cdot|div|"
    r"setminus|emptyset|varnothing|cup|cap|subset|subseteq|supset|supseteq|in\b|notin|"
    r"forall|exists|infty|partial|nabla|sum|prod|int\b|"
    r"frac|dfrac|tfrac|sqrt|underbrace|overbrace|"
    r"text|texttt|textbf|textit|textrm|mathrm|mathbf|mathcal|mathbb|operatorname|"
    r"begin|end|aligned|"
    r"alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|iota|kappa|"
    r"lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega|"
    r"Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega|"
    r"dots|ldots|cdots|vdots|ddots|Vert|vert|lceil|rceil|lfloor|rfloor"
    r")(?![a-zA-Z])"
)

INLINE_CODE_LATEX_RE = re.compile(
    r"(?<![A-Za-z0-9_/.-])\\(?:"
    r"le|ge|leq|geq|neq|approx|rightarrow|leftarrow|leftrightarrow|"
    r"times|cdot|frac|setminus|emptyset|infty|underbrace|xrightarrow|text\{"
    r")(?![a-zA-Z])"
)

FRONTMATTER_RE = re.compile(r"\A---\r?\n(.*?)\r?\n---\r?\n", flags=re.S)
MATH_TRUE_RE = re.compile(r"^math:\s*true\b", flags=re.M)
FENCED_CODE_RE = re.compile(
    r"(?:^|\n)[ \t]*(```+|~~~+)[^\n]*\n.*?\n[ \t]*\1[ \t]*(?=\n|$)",
    flags=re.S,
)
INLINE_CODE_RE = re.compile(r"(`+)([^`\n]+?)\1")
DOUBLE_DOLLAR_RE = re.compile(r"\$\$.*?\$\$", flags=re.S)
SINGLE_DOLLAR_RE = re.compile(r"\$(?!\s)([^$\n]+?)(?<!\s)\$")


def _preserve_newlines(match: re.Match[str]) -> str:
    return "\n" * match.group(0).count("\n")


def _line_number(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def _is_currency_pair(no_dd_text: str, match: re.Match[str]) -> bool:
    """Return True when `$...$` is just prose between two USD amounts (`$100 ... $200`)."""
    inner = match.group(1)
    after = no_dd_text[match.end() : match.end() + 1]
    if re.match(r"^[0-9]", inner) and re.match(r"^[0-9]", after):
        return True
    return False


def check_markdown_file(path: Path) -> list[str]:
    errors: list[str] = []
    raw = path.read_text(encoding="utf-8")

    fm_match = FRONTMATTER_RE.match(raw)
    has_math_frontmatter = False
    body_start_line = 1
    if fm_match:
        fm = fm_match.group(1)
        has_math_frontmatter = bool(MATH_TRUE_RE.search(fm))
        body_start_line = raw.count("\n", 0, fm_match.end()) + 1
        body = raw[fm_match.end() :]
    else:
        body = raw

    stripped = FENCED_CODE_RE.sub(_preserve_newlines, body)

    # Check inline code spans for accidental prose LaTeX (e.g. `\le 1` instead of `≤ 1`).
    for code_match in INLINE_CODE_RE.finditer(stripped):
        span = code_match.group(2)
        bad = INLINE_CODE_LATEX_RE.search(span)
        if bad:
            line_no = body_start_line + _line_number(stripped, code_match.start()) - 1
            errors.append(
                f"{path}:{line_no}: inline code span `{span}` contains raw LaTeX `{bad.group(0)}` (use Unicode instead)"
            )

    stripped = INLINE_CODE_RE.sub(lambda m: " " * len(m.group(0)), stripped)

    dd_matches = list(DOUBLE_DOLLAR_RE.finditer(stripped))
    if dd_matches and not has_math_frontmatter:
        first_line = body_start_line + _line_number(stripped, dd_matches[0].start()) - 1
        errors.append(
            f"{path}:{first_line}: uses `$$...$$` math but is missing `math: true` in frontmatter"
        )

    no_dd = DOUBLE_DOLLAR_RE.sub(_preserve_newlines, stripped)

    for sd_match in SINGLE_DOLLAR_RE.finditer(no_dd):
        if _is_currency_pair(no_dd, sd_match):
            continue
        inner = sd_match.group(1)
        line_no = body_start_line + _line_number(no_dd, sd_match.start()) - 1
        errors.append(
            f"{path}:{line_no}: unrendered single-dollar math `${inner}$` "
            f"(use Unicode/inline code for simple symbols or `$$...$$` + `math: true` for KaTeX)"
        )

    no_sd = SINGLE_DOLLAR_RE.sub(
        lambda m: m.group(0) if _is_currency_pair(no_dd, m) else " " * len(m.group(0)),
        no_dd,
    )
    for cmd_match in LATEX_CMD_RE.finditer(no_sd):
        line_no = body_start_line + _line_number(no_sd, cmd_match.start()) - 1
        errors.append(
            f"{path}:{line_no}: stray unescaped LaTeX command `{cmd_match.group(0)}` outside `$$...$$`"
        )

    return errors


def check_built_site(site_dir: Path) -> list[str]:
    errors: list[str] = []
    skip_tag_re = re.compile(r"<(script|style|pre|code)\b[^>]*>.*?</\1>", flags=re.S | re.I)
    kramdown_math_re = re.compile(r"\\\[.*?\\\]|\\\(.*?\\\)", flags=re.S)

    for html_path in sorted(site_dir.rglob("*.html")):
        rel = html_path.relative_to(site_dir)
        if rel.parts and rel.parts[0] in ("talks", "samples", "terraform"):
            continue

        raw_html = html_path.read_text(encoding="utf-8", errors="replace")
        has_katex = "katex.min.js" in raw_html
        visible = skip_tag_re.sub(_preserve_newlines, raw_html)

        for dd in DOUBLE_DOLLAR_RE.finditer(visible):
            snippet = dd.group(0).strip().replace("\n", " ")[:80]
            errors.append(
                f"{html_path}: unparsed `$$...$$` remained in compiled HTML: `{snippet}`"
            )

        math_spans = list(kramdown_math_re.finditer(visible))
        if math_spans and not has_katex:
            errors.append(
                f"{html_path}: contains compiled Kramdown math (`\\(...\\)` / `\\[...\\]`) without `katex.min.js`"
            )

        for ms in math_spans:
            content = ms.group(0)
            if "<em" in content or "<strong" in content:
                errors.append(
                    f"{html_path}: HTML emphasis tag injected inside compiled math: `{content[:80]}`"
                )

        outside_math = kramdown_math_re.sub(_preserve_newlines, visible)
        for cmd in LATEX_CMD_RE.finditer(outside_math):
            line_no = _line_number(outside_math, cmd.start())
            errors.append(
                f"{html_path}:{line_no}: unrendered LaTeX command `{cmd.group(0)}` in compiled HTML"
            )

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root",
        type=Path,
        default=Path("."),
        help="Repository root directory (default: current directory).",
    )
    parser.add_argument(
        "--site-dir",
        type=Path,
        default=None,
        help="Optional compiled Jekyll `_site` directory to validate.",
    )
    args = parser.parse_args()

    os.chdir(args.root)
    source_files: list[Path] = []
    seen: set[Path] = set()
    for pattern in SOURCE_GLOBS:
        for hit in sorted(glob.glob(pattern, recursive=True)):
            p = Path(hit)
            if p.name in {"AGENTS.md", "CLAUDE.md"}:
                continue  # agent rules, not site content
            if p.is_file() and p not in seen:
                seen.add(p)
                source_files.append(p)

    all_errors: list[str] = []
    for src in source_files:
        all_errors.extend(check_markdown_file(src))

    checked_site = False
    if args.site_dir is not None:
        if not args.site_dir.is_dir():
            print(f"error: --site-dir {args.site_dir} does not exist", file=sys.stderr)
            return 2
        all_errors.extend(check_built_site(args.site_dir))
        checked_site = True

    if all_errors:
        print(f"Math notation lint found {len(all_errors)} issue(s):", file=sys.stderr)
        for err in all_errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    site_msg = f" and compiled HTML in {args.site_dir}" if checked_site else ""
    print(f"Math notation lint passed ({len(source_files)} Markdown files{site_msg}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
