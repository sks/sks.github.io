---
name: write-post
description: Drafts a new Production Notes post, or rewrites most of an existing one, in the site's voice and structure. Use when asked to write, draft, outline or substantially rewrite a blog post. Hand off to post-seo and publish-post when the draft is done.
---

# Write a post

Front matter and body format: [`_posts/AGENTS.md`](../../_posts/AGENTS.md).
This skill is about what to say and how to say it.

## Steps

1. **Name the reader and their question.** One sentence: "A <role> who <situation>
   wants to know <question>." The question becomes the title and the Quick answer.
   State it to the maintainer before drafting.
2. **Check it is new.** Search existing posts first:
   `grep -il "<key term>" _posts/*.md` and the `/search/` page. If a post already
   answers it, propose updating that post instead of writing a second one.
3. **Collect evidence before prose.** Measurements with the conditions they were
   taken under, links to primary sources (docs, RFCs, source code, PRs), and the
   failure story. Never invent a number, quote or benchmark. If evidence is
   missing, say so in the draft as `TODO(evidence): ...` and tell the maintainer.
4. **Pick a shape** from the table below and outline the headings. Share the
   outline before writing the full draft if the post is long.
5. **Draft** following the voice rules.
6. **Edit** with the cut list, then read the Quick answer alone: does it answer
   the question without the rest of the post?
7. **Hand off:** run [`post-seo`](../post-seo/SKILL.md), then
   [`publish-post`](../publish-post/SKILL.md).

## Shapes that work here

| Shape | Use for | Outline | Example |
| --- | --- | --- | --- |
| Explainer | Teaching a concept | Quick answer, What you'll learn, concepts, worked example, Key takeaways, Next up | [`testing-rego-policies-opa-test`](../../_posts/2026-12-21-testing-rego-policies-opa-test.md) |
| Field guide | Debugging a class of problems | Symptom lookup table, one section per cause with a **Quick test**, Checklist | [`agent-framework-usual-suspects`](../../_posts/2026-12-23-agent-framework-usual-suspects.md) |
| Lessons | Rules learned the hard way | Quick answer, numbered lessons each ending in **Do this:**, copy-paste kit, checklist | [`write-engineering-rules-coding-agents-follow`](../../_posts/2026-12-17-write-engineering-rules-coding-agents-follow.md) |
| Investigation | A number that changed and why | Summary plus a measured-on line, Key takeaways, the numbers, causes, fix, keeping it fixed, Checklist | [`why-our-go-agent-binary-was-129mb-go-linker-dce`](../../_posts/2026-12-03-why-our-go-agent-binary-was-129mb-go-linker-dce.md) |

End every post with something the reader can act on: a checklist, a kit, or
"Next up" and related links.

## Voice

- Write to one engineer. Use "you" for the reader and "we" for the team that did the work.
- Plain words and short sentences. One idea per paragraph.
- Explain a term or acronym the first time it appears.
- Concrete over abstract: name the tool, the flag, the version, the number and its unit.
- Take a position and give its cost: "We'd pick X, because Y; it costs Z."
- Show, then tell: an example, a log line or a table before the general rule.
- Prefer commas, colons and full stops to em dashes.

## Cut list

Remove on the edit pass:

- Hype and filler: "game-changer", "seamless", "robust", "leverage", "unlock",
  "delve", "in today's fast-paced world", "it's important to note".
- Throat-clearing intros. The Quick answer is the intro.
- Hedges stacked on hedges ("might potentially"). Say what you know and what you don't.
- Lists of three adjectives, and a summary paragraph that repeats the headings.
- Any paragraph the reader could skip without losing a fact or a step.

## Red flags

- A number with no source or measurement conditions.
- A post that needs another post to make sense. Link it, but stand alone.
- A heading that is a pun rather than a promise of what the section answers.
- Code that will not run as shown, without saying it is pseudocode.
