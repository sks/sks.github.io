# Agent Guide: Production Notes

Jekyll blog at https://productionnotes.dev, built by GitHub Pages from `main`.
This file holds repo-wide rules only. Rules for posts live in
[`_posts/AGENTS.md`](_posts/AGENTS.md). Workflows live in [`skills/`](skills/).
If [`AGENTS.local.md`](AGENTS.local.md) exists, read it too: it holds the
maintainer's private rules and is never committed.

## Boundaries

**Always**
- Run the checks in Commands and paste the output before saying you are done.
- Keep the change inside the task. Note anything else for the maintainer instead.
- Read a post before editing it, and keep its published permalink unchanged.

**Ask first**
- Publishing: removing `published: false`, or pushing to `main` (it deploys).
- Changing a published post's title, permalink or main claims.
- Editing `_config.yml`, `_layouts/`, `_includes/`, CI workflows or the Makefile.
- Adding a third-party script, font or embed to the site.
- Deleting posts, pages or images.

**Never**
- Merge or push while `make check` or the deploy workflow is failing.
- Commit secrets, `.env` files, signed URLs, `LAZYWEB-INSTALL.md` or `AGENTS.local.md`.
- Put customer names or private code into a post unless the maintainer gave them to you for it.
- Use `{% post_url %}`: it breaks the build when the target moves. Link `/blog/<slug>/`.
- Add a third-party script without an `integrity` hash and a pinned version.

## Commands

```bash
make site         # build exactly like GitHub Pages (Docker), then add Markdown copies
make check        # make site + math check + agent-docs check
make agent-docs   # this file, _posts/AGENTS.md and skills/: names, size, links, owners
```

Done means `make check` passes and you pasted its last lines. After a push,
`gh run list --workflow jekyll.yml --limit 1` must show `success`.

## Repo map

| Path | What it is |
| --- | --- |
| `_posts/` | Posts. One file per post, `YYYY-MM-DD-slug.md`. |
| `series/`, `start/`, `topics/`, `checklists/` | Hub pages that link posts together. |
| `_includes/`, `_layouts/`, `_sass/` | Site templates and styles. |
| `assets/images/` | Images and social cards (`og-*.png`). |
| `llms.txt`, `posts-index.json` | Agent-facing site map and post index, generated from posts. |
| `scripts/` | Build checks. Only allow-listed scripts are committed (see `.gitignore`). |
| `talks/` | Conference decks (Marp). Not part of the site build. |

## Skills

Read the matching `SKILL.md` before starting the task.

| Skill | Use when |
| --- | --- |
| [`write-post`](skills/write-post/SKILL.md) | Drafting a new post or rewriting most of one. |
| [`post-seo`](skills/post-seo/SKILL.md) | Choosing titles, descriptions, FAQs and links, or tuning posts from Search Console data. |
| [`publish-post`](skills/publish-post/SKILL.md) | Getting a post ready to publish, or checking one before a push. |

## Keeping these rules healthy

- Every rule has one home. Link to it; do not restate it, and never restate a number.
- When a session teaches you a durable lesson, propose a one-line edit to the file that owns it.
- `make agent-docs` runs in CI on every push and pull request. Fix what it reports instead of loosening it.
