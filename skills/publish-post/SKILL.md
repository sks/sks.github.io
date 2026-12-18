---
name: publish-post
description: Checks a post is ready, builds the site like GitHub Pages, and publishes it. Use before removing published false, before pushing any post change to main, or when asked whether a post is ready.
---

# Publish a post

Rules checked here live in [`_posts/AGENTS.md`](../../_posts/AGENTS.md) and
[`AGENTS.md`](../../AGENTS.md). If `AGENTS.local.md` exists, apply it too.

## Steps

1. **Read the whole post**, front matter included, against `_posts/AGENTS.md`.
   Fix anything missing. Report anything you are unsure about instead of guessing.
2. **Private-content pass.** Apply `AGENTS.local.md` if present. Flag customer
   names, internal links, private repos and unreleased features to the maintainer.
3. **Links.** Every `/blog/<slug>/` link must match a `permalink:` in `_posts/`:
   `grep -l "permalink: /blog/<slug>/" _posts/*.md`.
4. **Build and check.** Run `make check` and paste the last lines.
5. **Look at the build.** In the `make site` output folder, open the post's
   `index.html` and confirm:
   - `<title>` uses `seo_title` when set, and the description meta is right.
   - The FAQ section and diagrams render.
   - `index.md` next to it reads cleanly as plain Markdown.
6. **Publish (ask first).** Remove `published: false`. Commit as
   `blog: <slug>: <what changed>` and push only when the maintainer says so.
7. **Verify live.** `gh run watch` the deploy, then `curl -sI` the post URL and
   its `index.md`. Both must return 200.
8. **Tell the maintainer** what to do outside the repo: request indexing in
   Google Search Console and Bing Webmaster Tools, and share the link.

## Delivery gates

Put this table in your final message. Every row is **Done** (with evidence)
or **N/A** (with a reason). Never blank.

| Gate | Status |
| --- | --- |
| Front matter matches `_posts/AGENTS.md` | |
| Quick answer answers the title on its own | |
| FAQs present and phrased as searches | |
| Links out to related posts; at least one older post links in | |
| Topic hub or starter pack updated, or N/A | |
| Images have alt text; diagrams render | |
| `make check` passes (output pasted) | |
| Live URL and `index.md` return 200 | |
