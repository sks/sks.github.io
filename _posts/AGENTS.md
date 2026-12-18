# Post rules

Applies to every file in `_posts/`. Repo-wide rules: [`../AGENTS.md`](../AGENTS.md).
This file owns the numbers below. Skills link here instead of repeating them.

## File and URL

- Name: `YYYY-MM-DD-slug.md`. Set `permalink: /blog/<slug>/` to match.
- The permalink is permanent once published. To move a post, keep the old URL
  as a redirect page (see `/blog/ai-incident-triage-sre/` for the pattern).
- Drafts: `published: false` on the line after `layout`. The date is the publish
  day; `future: true` in `_config.yml` builds future-dated posts, so a date alone
  does not hide a post.

## Front matter

Required on every post:

| Field | Rule |
| --- | --- |
| `layout` | `post` |
| `title` | The headline readers see. Any length. |
| `date` | `YYYY-MM-DD HH:MM:SS -0800` |
| `description` | **120–160 characters.** One or two plain sentences that answer the searcher's question. Used for the search snippet, social cards and agent copies. |
| `tags` | 3–7 existing tags. Reuse before inventing (`grep -h '^tags:' _posts/*.md`). |
| `permalink` | `/blog/<slug>/` |

Add when they apply:

| Field | Rule |
| --- | --- |
| `seo_title` | Set when `title` plus " \| Production Notes" would pass 65 characters. **At most 60 characters**, lead with the words people search. The H1 and social cards keep `title`. |
| `faqs` | 3–5 `question`/`answer` pairs. Questions phrased the way people search; answers 1–3 sentences that stand alone. They render on the page and as FAQ structured data. |
| `series`, `series_order` | Exact series name. The series page lists the post automatically. |
| `image` | Social card path under `/assets/images/`. Default `/assets/images/og-default.png`. |
| `mermaid: true` | Post has a ```` ```mermaid ```` block. |
| `math: true` | Post has math. Write `$$...$$`; `make check` fails on broken notation. |
| `last_modified_at` | Set when you change a published post's substance. |

## Body

- Open with a bolded **Quick answer.** or **Summary.** paragraph that answers the
  title's question in 2–4 sentences. Search engines and AI answers quote it.
- Headings are `##` and `###`. Never a second `#` heading.
- Every code block names its language.
- Internal links are root paths: `/blog/<slug>/`, `/series/<name>/`, `/topics/<name>/`.
- Stable anchors use kramdown IDs on headings only: `## Checklist {#checklist}`.
  Other `{: ...}` attribute lines and Liquid tags are stripped from the Markdown
  copy agents read, so the text must make sense without them.
- Version- or date-sensitive claims say what was measured and when, in one italic line.
