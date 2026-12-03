# Production Notes

Personal engineering blog — enterprise AI agents, workflows, Go, and production systems.

**Live at:** [productionnotes.dev](https://productionnotes.dev) (GitHub Pages source: `sks.github.io`)

**SEO & ops docs:** [`docs/dns-setup.md`](docs/dns-setup.md) · [`docs/search-console.md`](docs/search-console.md) · [`docs/distribution-sprint.md`](docs/distribution-sprint.md) · [`docs/linkedin-carousel-template.md`](docs/linkedin-carousel-template.md) · [`docs/geo-citation-probes.md`](docs/geo-citation-probes.md) · [`docs/gsc-weekly-checklist.md`](docs/gsc-weekly-checklist.md)

---

## Featured series: Building an Enterprise AI Agent Platform in Go

A 30+ post practitioner series on building a production AI agent platform in Go — from language choice through workflows, SRE triage, and enterprise platform lessons. Based on real production work on [Aiden](https://productionnotes.dev/blog/aiden-platform/), StackGen's enterprise agent orchestration platform.

**Series hub:** [enterprise-ai-agents-go](https://productionnotes.dev/series/enterprise-ai-agents-go/)

**Starter packs:** [SRE on-call](https://productionnotes.dev/start/sre-on-call/) · [Go runtime](https://productionnotes.dev/start/go-runtime/)

**Checklists:** [Evidence-gated RCA](https://productionnotes.dev/checklists/evidence-gated-rca/) · [Done?](https://productionnotes.dev/checklists/agent-done/)

**Distribution:** [`docs/distribution-sprint.md`](docs/distribution-sprint.md) · [`docs/linkedin-carousel-template.md`](docs/linkedin-carousel-template.md) · [`docs/geo-citation-probes.md`](docs/geo-citation-probes.md)

| # | Post | What it covers |
|---|------|----------------|
| 1 | [Why We Chose Go](https://productionnotes.dev/blog/why-go/) | Go vs Python for AI agents |
| 2 | [TOML Over YAML](https://productionnotes.dev/blog/toml-over-yaml/) | Config format trade-offs |
| 3 | [Go Platform Architecture at Speed](https://productionnotes.dev/blog/anatomy-of-a-platform/) | Growing a Go codebase fast |
| 4 | [ReAcTree Bugs](https://productionnotes.dev/blog/reactree-bugs/) | Production bugs in agent trees |
| 5 | [Pensieve Memory](https://productionnotes.dev/blog/pensieve-memory/) | Memory for agents that forget |
| 6 | [Agent Skill Distillation](https://productionnotes.dev/blog/skill-distillation/) | Learning without fine-tuning |
| 7 | [The HITL Paradox](https://productionnotes.dev/blog/hitl-paradox/) | When human approval hurts |
| 8 | [Defense in Depth](https://productionnotes.dev/blog/defense-in-depth/) | Security for tool-wielding agents |
| 9 | [Observability](https://productionnotes.dev/blog/observability/) | APM vs agent workloads |
| 10 | [Terraform Config](https://productionnotes.dev/blog/terraform-config/) | IaC for agent governance |
| 11 | [Runtime vs Platform](https://productionnotes.dev/blog/aiden-platform/) | CLI agent → multi-tenant platform |
| 12 | [Open Source Ecosystem](https://productionnotes.dev/blog/open-source-ecosystem/) | Contributing while shipping commercially |
| 13 | [JSON Repair Layers](https://productionnotes.dev/blog/json-repair-layers/) | Why one repair pass isn't enough |
| 14 | [LLM Performance Metrics](https://productionnotes.dev/blog/web-metrics-to-llm-metrics/) | Metrics for agent systems |
| 15 | [CCE Cloud Entitlements](https://productionnotes.dev/blog/cce-cloud-entitlements/) | Cloud entitlement patterns |
| 16 | [AI Incident Triage](https://stackgen.com/blog/ai-incident-triage-for-sres-what-works-on-call) | What helps on-call SREs (canonical on StackGen; `/blog/ai-incident-triage-sre/` redirects) |
| 17 | [Evidence-Gated RCA](https://productionnotes.dev/blog/evidence-gated-multiplane-rca/) | Multi-plane investigation |
| 18 | [LLM Tokenomics](https://productionnotes.dev/blog/maintaining-tokenomics-with-aiden/) | Context budgets & FinOps |
| 19 | [Your RCA Agent Needs a Map](https://productionnotes.dev/blog/agents-need-a-map-not-a-script/) | Runbooks vs topology, gates, verify-first |

Later posts in the same series (curiosity gates, completion loops, invent-vs-create, abandon-after-lead, loop salvage, prompt caching, mid-run steering, PII redaction) continue on the [series hub](https://productionnotes.dev/series/enterprise-ai-agents-go/).

**Topic hubs:** [workflows](https://productionnotes.dev/topics/ai-agent-workflows/) · [SRE](https://productionnotes.dev/topics/ai-agents-sre/) · [Go agents](https://productionnotes.dev/topics/go-ai-agents/)

---

## Local development

[Jekyll](https://jekyllrb.com/) + [Minima](https://github.com/jekyll/minima) on [GitHub Pages](https://pages.github.com/).

```bash
bundle install
bundle exec jekyll serve
# http://localhost:4000
```

## Repo structure

```
├── _config.yml          # Site URL, author, SEO defaults, plugins
├── _posts/              # Blog posts
├── _includes/           # head, header, footer, head-custom, author-bio, subscribe, post-nav
├── _layouts/            # default (skip link + theme JS), post, home
├── _sass/custom.scss    # Dark/light theme tokens + reading UX styles
├── _includes/site.js    # Theme toggle, copy-code, back-to-top (inlined)
├── series/              # Series pillar page
├── topics/              # Topic hub pages (FAQ + schema)
├── tags/                # Tag archive pages
├── assets/images/       # OG social cards (og-*.png)
├── docs/                # DNS, GSC, distribution playbooks
├── CNAME                # productionnotes.dev
└── robots.txt
```

## Writing a new post

```
_posts/YYYY-MM-DD-post-slug.md
```

```yaml
---
layout: post
title: "Your Post Title"
date: YYYY-MM-DD HH:MM:SS -0700
series: "Building an Enterprise AI Agent Platform in Go"  # optional
series_order: N
description: "Keyword-rich one-liner under 155 chars."
tags: [ai-agents, workflows]
image: /assets/images/og-default.png  # or post-specific og-*.png
---
```

URLs: `permalink: /blog/:title/` — no dates in paths.

### Publish checklist

- Confirm the filename uses the publish date and final slug: `_posts/YYYY-MM-DD-post-slug.md`.
- Verify front matter before push: `title`, `date`, `description`, and `tags` are filled in, and add `series` / `series_order` when the post belongs to a series.
- Check whether the default social image is sufficient or whether the post needs its own `image` value.
- Proofread the post body for broken links, unfinished placeholders, and formatting issues in headings, lists, and code fences.
- Make sure the post is ready to publish on its intended date/time, since the existing GitHub Pages workflow will build and deploy from `main` after push.
- When updating an existing published post, add a reader-visible `[updated <YYYY-mmm-DD> — <reason>]` callout (and bump `last_modified_at` in front matter) so readers and search engines see what changed.

## License

Content © Sabith K S. All rights reserved.

## Connect

- **GitHub:** [@sks](https://github.com/sks)
- **LinkedIn:** [Sabith](https://linkedin.com/in/sabithks)
- **StackGen:** [stackgen.com](https://stackgen.com)
