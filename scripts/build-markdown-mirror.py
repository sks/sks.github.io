#!/usr/bin/env python3
"""Write a clean Markdown copy of every published post next to its HTML.

Why this exists:
- AI agents and answer engines mostly fetch pages without running JavaScript.
  A Markdown copy at <post-url>index.md is the cheapest, most faithful thing
  they can read: no nav, no CSS, no callouts, just the post.
- The deploy uses actions/jekyll-build-pages, which runs GitHub Pages' safe
  mode and ignores _plugins/. So this runs as a post-build step instead.

It covers existing and future posts with no per-post work: every run walks
all of _posts/, and every published post must map to a built HTML page.
A post that does not (a permalink this script resolves differently from
Jekyll) fails the build, so coverage cannot silently drift.

The <link rel="alternate" type="text/markdown"> tag in
_includes/head-custom.html and the md_url field in posts-index.json point
at the same <post-url>index.md path; keep the three in step.

Stdlib only: the GitHub runner's system Python cannot pip install.
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

POST_NAME = re.compile(r"^(\d{4})-(\d{2})-(\d{2})-(.+)\.(md|markdown)$")
FRONT_MATTER = re.compile(r"\A---\s*\n(.*?)\n---\s*\n", re.S)
TOP_KEY = re.compile(r"^([A-Za-z_][\w-]*):\s*(.*)$")
LIQUID_TAG_LINE = re.compile(r"^\s*\{%-?\s*(include|raw|endraw|comment|endcomment)\b.*?-?%\}\s*$")
LIQUID_RAW_INLINE = re.compile(r"\{%-?\s*(raw|endraw)\s*-?%\}")
IAL_LINE = re.compile(r"^\s*\{:\s*[^}]*\}\s*$")
IAL_TRAILING = re.compile(r"\s*\{:\s*[.#][^}]*\}\s*$")
ROOT_LINK = re.compile(r"\]\((/[^)\s]*)")


def scalar(raw: str):
    """Parse the small subset of YAML used by top-level front matter keys."""
    value = raw.strip()
    if " #" in value and not value.startswith(("'", '"')):
        value = value.split(" #", 1)[0].rstrip()
    if value.startswith("[") and value.endswith("]"):
        return [scalar(item) for item in value[1:-1].split(",") if item.strip()]
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        inner = value[1:-1]
        return inner.replace('\\"', '"') if value[0] == '"' else inner.replace("''", "'")
    if value in ("true", "false"):
        return value == "true"
    return value


def parse_front_matter(text: str):
    match = FRONT_MATTER.match(text)
    if not match:
        return None, text
    meta = {}
    for line in match.group(1).splitlines():
        # Nested keys (faqs, lists of maps) are indented: skip them. Only
        # top-level scalars and inline lists matter here.
        key = TOP_KEY.match(line)
        if key and key.group(2).strip() not in ("", "|", ">", "|-", ">-"):
            meta[key.group(1)] = scalar(key.group(2))
    return meta, text[match.end():]


def post_url(meta: dict, slug: str, default_permalink: str) -> str:
    if meta.get("permalink"):
        url = str(meta["permalink"])
    else:
        url = default_permalink.replace(":title", str(meta.get("slug") or slug))
    if ":" in url:
        raise ValueError(f"unsupported permalink placeholder in {url!r}")
    if not url.startswith("/"):
        url = "/" + url
    if not url.endswith("/"):
        raise ValueError(f"permalink {url!r} is not a directory URL")
    return url


def clean_body(body: str, site_url: str) -> str:
    out = []
    in_fence = False
    for line in body.splitlines():
        if line.lstrip().startswith(("```", "~~~")):
            in_fence = not in_fence
        if LIQUID_TAG_LINE.match(line):
            continue
        line = LIQUID_RAW_INLINE.sub("", line)
        if not in_fence:
            if IAL_LINE.match(line):
                continue
            line = IAL_TRAILING.sub("", line)
            line = ROOT_LINK.sub(lambda m: "](" + site_url + m.group(1), line)
        out.append(line)
    text = "\n".join(out).strip("\n")
    return re.sub(r"\n{3,}", "\n\n", text) + "\n"


def yaml_str(value) -> str:
    return '"' + str(value).replace("\\", "\\\\").replace('"', '\\"') + '"'


REDIRECT_RE = re.compile(r'<meta\s+http-equiv="refresh"\s+content="\d+;\s*url=([^"]+)"', re.I)


def render(meta: dict, body: str, url: str, date: str, site_url: str, agent_guide: str = "") -> str:
    title = str(meta.get("title") or "")
    description = str(meta.get("description") or "")
    # A post whose body is a redirect stub has moved; point to where it lives
    # now instead of republishing the stub as if this site were the original.
    moved = REDIRECT_RE.search(body)
    head = ["---", f"title: {yaml_str(title)}"]
    if description:
        head.append(f"description: {yaml_str(description)}")
    head.append(f"date: {date}")
    head.append(f"canonical: {moved.group(1) if moved else site_url + url}")
    tags = meta.get("tags")
    if isinstance(tags, list) and tags:
        head.append("tags: [" + ", ".join(str(t) for t in tags) + "]")
    if meta.get("series"):
        head.append(f"series: {yaml_str(meta['series'])}")
        if meta.get("series_order"):
            head.append(f"series_order: {meta['series_order']}")
    head.append(f"author: {yaml_str(meta.get('author') or 'Sabith K S')}")
    head.append("---")
    lead = [f"# {title}", ""]
    if description:
        lead += [f"> {description}", ""]
    if moved:
        lead += [f"This post moved to {moved.group(1)}. Read and cite it there.", ""]
        return "\n".join(head) + "\n\n" + "\n".join(lead)
    if agent_guide:
        lead += [
            "Production Notes publishes a public search API over its indexed pages; "
            f"the guide is at {agent_guide}.",
            "",
        ]
    return "\n".join(head) + "\n\n" + "\n".join(lead) + "\n" + clean_body(body, site_url)


def site_config(src: Path):
    url, permalink, lazyweb_base = "", "/blog/:title/", ""
    config = src / "_config.yml"
    if config.exists():
        section = None
        for line in config.read_text(encoding="utf-8").splitlines():
            key = TOP_KEY.match(line)
            if key:
                section = key.group(1)
                if section == "url":
                    url = str(scalar(key.group(2)))
                elif section == "permalink":
                    permalink = str(scalar(key.group(2)))
            elif section == "lazyweb":
                # lazyweb:\n  base: "https://..." (Lazyweb's hosted agent guide)
                nested = re.match(r"^\s+base:\s*(.+)$", line)
                if nested:
                    lazyweb_base = str(scalar(nested.group(1))).rstrip("/")
    return url.rstrip("/"), permalink, lazyweb_base


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--src", default=".", help="Jekyll source directory")
    parser.add_argument("--site-dir", default="_site", help="built site directory")
    args = parser.parse_args()

    src, site = Path(args.src), Path(args.site_dir)
    site_url, default_permalink, lazyweb_base = site_config(src)
    agent_guide = lazyweb_base + "/agent-access" if lazyweb_base else ""
    written, errors = 0, []

    for path in sorted((src / "_posts").iterdir()):
        name = POST_NAME.match(path.name)
        if not name:
            continue
        meta, body = parse_front_matter(path.read_text(encoding="utf-8"))
        if meta is None:
            errors.append(f"{path}: no front matter")
            continue
        if meta.get("published") is False:
            continue
        try:
            url = post_url(meta, name.group(4), default_permalink)
        except ValueError as exc:
            errors.append(f"{path}: {exc}")
            continue
        out_dir = site / url.strip("/")
        if not (out_dir / "index.html").exists():
            errors.append(f"{path}: expected built page {out_dir / 'index.html'} not found")
            continue
        date = "-".join(name.group(1, 2, 3))
        (out_dir / "index.md").write_text(
            render(meta, body, url, date, site_url, agent_guide), encoding="utf-8"
        )
        written += 1

    # The homepage advertises the site map as Markdown. GitHub Pages serves
    # .txt as text/plain, so publish the same file under a .md name too.
    llms = site / "llms.txt"
    if llms.exists():
        (site / "llms.md").write_bytes(llms.read_bytes())
    else:
        errors.append(f"{llms} not found; homepage Markdown alternate would 404")

    for err in errors:
        print(f"error: {err}", file=sys.stderr)
    print(f"markdown mirror: wrote {written} post(s), {len(errors)} error(s)")
    return 1 if errors or written == 0 else 0


if __name__ == "__main__":
    sys.exit(main())
