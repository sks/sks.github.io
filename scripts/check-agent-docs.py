#!/usr/bin/env python3
"""Fail when the agent rules drift: AGENTS.md files, CLAUDE.md files and skills/.

Checks, after /blog/write-engineering-rules-coding-agents-follow/:
  - files are named exactly AGENTS.md / CLAUDE.md / SKILL.md
  - the root file and every root-to-folder chain stay inside their byte budgets
  - Boundaries and Commands are the first two sections of the root file
  - required guardrails are still present (a cut file can keep valid links)
  - every relative link points at a file that exists
  - every skill has a name matching its folder and a "use when" description,
    and is listed in the root file
  - each number has one owner: limits live in _posts/AGENTS.md only

Usage: python3 scripts/check-agent-docs.py [--root .]
"""
import argparse
import re
import sys
from pathlib import Path

ROOT_BUDGET = 8 * 1024
CHAIN_BUDGET = 32 * 1024  # Codex project_doc_max_bytes default
SKIP_PARTS = {".git", "node_modules", "_site", "worktrees", "vendor", "talks", "samples"}
OPTIONAL_LINKS = {"AGENTS.local.md"}  # local-only, absent in CI

REQUIRED = {
    "AGENTS.md": ["## Boundaries", "## Commands", "make check", "Merge or push while",
                  "post_url", "integrity", "AGENTS.local.md"],
    "_posts/AGENTS.md": ["seo_title", "description", "permalink is permanent", "faqs"],
}
# Numbers with one home. They may appear only in their owner file.
OWNED = {
    r"120\s*[–-]\s*160": "_posts/AGENTS.md",
    r"\b60 characters\b": "_posts/AGENTS.md",
    r"\b65 characters\b": "_posts/AGENTS.md",
}
LINK = re.compile(r"\]\(([^)\s#]+)(?:#[^)]*)?\)")
FENCE = re.compile(r"^(```|~~~).*?^\1", re.S | re.M)


def rel(p: Path, root: Path) -> str:
    return p.relative_to(root).as_posix()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=".")
    root = Path(ap.parse_args().root).resolve()
    errors: list[str] = []

    docs = [p for p in root.rglob("*.md")
            if not SKIP_PARTS & set(p.relative_to(root).parts)
            and (p.name.lower() in {"agents.md", "claude.md", "skill.md"})]
    for p in docs:
        if p.name not in {"AGENTS.md", "CLAUDE.md", "SKILL.md"}:
            errors.append(f"{rel(p, root)}: must be named exactly {p.name.upper()[:-3]}.md")

    agents = [p for p in docs if p.name == "AGENTS.md"]
    if not (root / "AGENTS.md").exists():
        print("AGENTS.md: missing at repo root")
        return 1
    root_text = (root / "AGENTS.md").read_text(encoding="utf-8")
    if len(root_text.encode()) > ROOT_BUDGET:
        errors.append(f"AGENTS.md: {len(root_text.encode())} B, budget {ROOT_BUDGET} B")
    for p in agents:
        chain = sum((d / "AGENTS.md").stat().st_size
                    for d in [p.parent, *p.parent.parents]
                    if (d / "AGENTS.md").exists() and root in [d, *d.parents])
        if chain > CHAIN_BUDGET:
            errors.append(f"{rel(p, root)}: chain {chain} B, budget {CHAIN_BUDGET} B")

    sections = re.findall(r"^## (.+)$", FENCE.sub("", root_text), re.M)
    if sections[:2] != ["Boundaries", "Commands"]:
        errors.append(f"AGENTS.md: first sections must be Boundaries, Commands (got {sections[:2]})")
    for name, markers in REQUIRED.items():
        f = root / name
        text = f.read_text(encoding="utf-8") if f.exists() else ""
        for m in markers:
            if m not in text:
                errors.append(f"{name}: required rule missing: {m!r}")

    for p in docs:
        text = p.read_text(encoding="utf-8")
        prose = FENCE.sub("", text)
        for target in LINK.findall(prose):
            if target.startswith(("http://", "https://", "mailto:", "/")):
                continue
            if Path(target).name in OPTIONAL_LINKS:
                continue
            if not (p.parent / target).exists():
                errors.append(f"{rel(p, root)}: broken link {target}")
        for pattern, owner in OWNED.items():
            if rel(p, root) != owner and re.search(pattern, prose):
                errors.append(f"{rel(p, root)}: restates a number owned by {owner} ({pattern}); link instead")

    for p in sorted((root / "skills").glob("*/SKILL.md")):
        text = p.read_text(encoding="utf-8")
        fm = re.match(r"---\n(.*?)\n---\n", text, re.S)
        meta = dict(re.findall(r"^(\w+):\s*(.+)$", fm.group(1), re.M)) if fm else {}
        folder = p.parent.name
        if meta.get("name") != folder:
            errors.append(f"{rel(p, root)}: name must be {folder!r}")
        desc = meta.get("description", "")
        if not desc or len(desc) > 1024 or "Use " not in desc:
            errors.append(f"{rel(p, root)}: description must say when to use it (\"Use when...\"), max 1024 chars")
        if f"skills/{folder}/SKILL.md" not in root_text:
            errors.append(f"AGENTS.md: skill {folder!r} is not listed")

    print("\n".join(errors) or f"agent docs OK ({len(docs)} files)")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
