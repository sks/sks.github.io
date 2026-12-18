---
name: post-seo
description: Chooses search titles, descriptions, slugs, FAQs and internal links for a post, and tunes existing posts from Google Search Console data. Use for a new post before publishing, or when asked to improve search traffic, click-through, titles or snippets.
---

# Search titles, snippets and links

Field rules and length limits: [`_posts/AGENTS.md`](../../_posts/AGENTS.md).
Do not change a published post's H1 (`title`) or permalink here: set
`seo_title` and `description` instead.

## New post

1. **Pick the query.** Write the phrase a practitioner would type, in their
   words, not ours ("OpenAI chat completions vs responses api", not "API
   surface trade-offs"). Check it against Search Console queries if the
   maintainer has an export.
2. **Title and `seo_title`.** The `title` can be a headline. If it is long,
   `seo_title` puts the query words first and drops the clever part.
3. **Description.** Answer the query in plain words, as if it were the only
   text the searcher sees. Include the main term once.
4. **Slug.** Short, lowercase, the query's key words. It never changes later.
5. **FAQs.** Write the questions people actually ask next. Each answer stands
   alone, because it is quoted on its own.
6. **Internal links.**
   - Out: link two or three related posts where the reader needs them.
   - In: add a link to the new post from at least one related older post and,
     if it fits, from a topic hub (`topics/`) or starter pack (`start/`).
     Hub changes: ask first.
7. **Tags.** Reuse existing tags.

## Refresh from Search Console

Input: an export folder with `Pages.csv` and `Queries.csv`, or the maintainer
pasting a page's Queries view. The export does not link queries to pages, so
word-matching is a guess; per-page Queries views are exact.

1. Rank pages by impressions. Work on the top ones only.
2. Bucket each by average position and act by bucket:

   | Position | Problem | Action |
   | --- | --- | --- |
   | 1–10, click rate under 2% | The snippet loses the click | Rewrite `seo_title` and `description` to match the top queries |
   | 11–20 | Almost on page one | Answer the top query higher on the page, add a section if it is missing, link to the page from stronger posts |
   | Over 20 | Not competitive yet | Leave titles alone. Improve the content or accept the query is not ours |

3. Ignore queries of eight or more words with zero clicks: they are usually
   prompt trackers and AI tools, not people.
4. Change one page's snippet once, then wait two to four weeks before judging.
   Put the date and the reason in the commit message.
5. Run [`publish-post`](../publish-post/SKILL.md) checks before pushing.

## Red flags

- A `seo_title` that promises something the post does not answer.
- The same `seo_title` or description on two pages.
- Keyword lists in descriptions. Write a sentence.
- Changing a permalink to "fix" SEO. Never.
