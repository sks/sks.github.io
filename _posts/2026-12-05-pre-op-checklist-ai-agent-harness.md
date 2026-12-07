---
layout: post
title: "Treat Every Agent Task Like Surgery: A Pre-Op Checklist for AI Agent Harnesses"
date: 2026-12-05 09:00:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 93
description: "Surgeons don't discover a missing instrument after the first incision. Agent harnesses shouldn't either. What ReWOO, Manus, Anthropic's tool search, CaMeL and the harness benchmarks teach about preparing the model before the run, and the readiness brief we shipped in Genie."
tags: [ai-agents, agent-harness, context-engineering, tool-use, mcp, go, reliability]
permalink: /blog/pre-op-checklist-ai-agent-harness/
faqs:
  - question: "What is a pre-op checklist for an AI agent?"
    answer: "Preparation the harness does before the model's first call: check that the tools work, lay out a fixed and relevant tool set, and brief the model on what is and is not available and when to stop. It borrows the structure of the WHO Surgical Safety Checklist: sign-in, time-out, sign-out."
  - question: "Should an agent get every tool upfront?"
    answer: "No. Large catalogs blow up the prompt and hurt tool selection. Give a checked core set upfront, keep that list fixed for the run, and provide one approved way to request more, such as a search_tools/call_tool bridge. Fetching a tool through the bridge does not change the advertised list."
  - question: "Why does changing the tool list mid-run hurt?"
    answer: "Tool schemas sit at the front of the prompt. Changing them breaks the KV-cache prefix for every later call, and earlier turns can end up referring to tools that no longer exist. Manus recommends masking tools rather than removing them for exactly this reason."
---

> **[updated 2026-Dec-06 — Since this post, sub-agents get the readiness check too: asking for a tool from an integration that failed its check names the integration as down instead of suggesting a spelling fix. Every run now logs its sign-out count (step 2 below). Genie also runs every request on one loop now, so the Simple, Hybrid and Plan paths described here are a single path; the brief still runs once per turn, before it. The [Terminal-Bench follow-up](/blog/fair-agent-harness-benchmark-terminal-bench/) measures the result: 18 of 18 solved.]**

Surgeons don't find out a retractor is broken after the first incision.

Before an operation the team runs a short ritual. Everyone confirms the patient and the procedure, the instrument tray gets checked and counted, and someone says out loud what could go wrong and what happens if it does. The WHO turned this into a 19-item checklist in 2008. Across eight hospitals, major complications fell by about a third and deaths nearly halved (Haynes et al., *NEJM* 2009).

I kept coming back to that picture while debugging our agent harness, [Genie](https://github.com/stackgenhq/homebrew-stackgen). In it, the surgeon is the model, the inference provider doing the actual work. The harness plays the rest of the team. Too often, our harness was handing the surgeon a tray mid-procedure, half-checked, and sometimes taking instruments away while the operation was still going.

This post covers what the research and production harnesses say about preparing the model *before* it starts, what Genie already did, and the first piece we shipped.

**Key takeaways**

- **Check the instruments before the first call.** A broken integration should be news at the start of the run, not on step 14.
- **Lay out a checked core set and keep it fixed.** Changing the tool list mid-run breaks the KV cache and confuses the model.
- **Keep one approved way to request more tools.** A full tray upfront doesn't scale to thousands of tools; on-demand discovery does.
- **Tell the model what's missing and what "done" means.** A one-paragraph brief beats a model that improvises a substitute or invents success.
- **Brief only when there's news.** A brief on every run costs tokens on every run.
{: .key-takeaways}

---

## The failure that started this

We ran Genie side by side with other harnesses on Terminal-Bench, using the same model with different scaffolding. That's the comparison the ICML 2026 paper *How good is your harness?* formalizes: it finds that choosing the best harness gains about as much as choosing the best model.

The most expensive failure wasn't a reasoning mistake. A `run_shell` call ran a pipeline. On timeout the harness killed the shell but not its child processes, which kept the output pipe open. One tool call blew through its 10-minute timeout and burned the whole 900-second task budget. The model never had a chance.

Other failures looked similar. An MCP server failed to connect, and the harness quietly skipped it. Its tools simply weren't in the list. The model, asked to "check the open PRs," planned around a GitHub integration that wasn't there. It tried `search_tools`, then `call_tool`, then improvised. In the worst runs it summarized work it never did.

In all of these the model was competent. The harness had handed it a tray without checking it first.

## What the research already knows

No paper applies the surgical checklist to agents. As far as I can find, that framing is new. But each step of the checklist already has prior work behind it.

**Brief the whole operation first.** [ReWOO](https://arxiv.org/abs/2305.18323) (2023) has a planner write the full tool-call plan before anything runs, with workers filling in the results. [LLMCompiler](https://arxiv.org/abs/2312.04511) (ICML'24) builds a dependency graph of tool calls and runs independent branches in parallel. Both are the "time-out" before the first incision: everyone agrees on the procedure.

**Choose the instruments for this patient.** The [ToolLLM](https://arxiv.org/abs/2307.16789) retriever picks a handful of relevant APIs out of 16,000 before reasoning starts. [RAG-MCP](https://arxiv.org/abs/2505.03275) does the same for MCP tool schemas and shows that a smaller prompt *improves* selection accuracy. Lay out the tray for the operation at hand, not for every operation.

**Don't change the tray mid-operation.** This is the most important lesson, and it comes from production rather than a paper. Manus's [*Context Engineering for AI Agents*](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus) calls KV-cache hit rate the single most important metric for a production agent. Tool definitions sit at the front of the prompt, so changing them invalidates the cache for everything after. It also leaves earlier turns pointing at tools that no longer exist. Their rule: **mask, don't remove.** Keep the tool list fixed and constrain *which* tools may be chosen instead.

**But don't lay out every instrument either.** [MCP-Zero](https://arxiv.org/abs/2506.01056) argues the opposite: let the agent ask for tools when it needs them, with large token savings over catalogs of thousands. Anthropic's [tool search tool](https://www.anthropic.com/engineering/advanced-tool-use) lands in between: 3–5 tools are always loaded, and the rest are deferred and fetched on demand. A good surgical tray has the essentials on it, and a nurse who can fetch anything else.

**Design the instruments for the operator.** [SWE-agent](https://arxiv.org/abs/2405.15793) showed that purpose-built commands with guardrails, such as an editor that runs a linter and refuses broken edits, beat a raw shell. That's the "instruments built for the operator" principle.

**Lock the plan before reading untrusted input.** [CaMeL](https://arxiv.org/abs/2503.18813) and [*Design Patterns for Securing LLM Agents*](https://arxiv.org/abs/2506.08837) fix the control flow from the trusted request *before* any untrusted data is seen. Plan-then-execute works as a security control too, not only for performance.

Put together, the synthesis is:

> **A checked core tray, laid out upfront, kept fixed for the run, with one approved way to request more.**

## Mapping the checklist to a harness

The WHO checklist has three pauses. Here's how they map:

| Surgical pause | Agent harness equivalent |
|---|---|
| **Sign-in**, before anaesthesia: identity, site, equipment checked | **Instrument check**: are the integrations up? Are the tokens valid? Is the sandbox alive? |
| **Time-out**, before incision: whole team confirms the plan and anticipated risks | **Operation brief**: goal, tools on the tray, tools that are *not* available, stop rule, definition of done |
| **Sign-out**, before leaving: instrument count, what to learn | **Debrief**: which tools were used, which had to be fetched mid-run (kit misses), and a better tray next time |

During the operation, one rule: **the tray doesn't change.**

## Where Genie stood

When I audited Genie against this, it was better than I expected:

- **Instruments chosen upfront: yes.** Simple mode selects tools once per run. It takes the pinned and direct tools, the completion tools, the discovery tools, and the top semantic matches for the question.
- **Fixed tray: mostly.** Simple mode marks its tool list as stable, and cache-capable providers never shrink it. Plan mode still re-filters tools each iteration when budgets run out.
- **A way to request more: yes.** `search_tools` and `call_tool` reach any catalog tool *without* adding it to the advertised list, so the cached prefix stays intact.

Two parts were missing, and they were exactly the ones from the failures above:

- **No instrument check.** An MCP server that failed to list was skipped silently. The model was never told.
- **No brief about what's missing.** Nothing said "GitHub is down for this run, don't plan around it."

## What we shipped: the readiness brief

The change is small on purpose.

**1. Tool providers can report their own readiness.** We added an optional interface:

```go
// ReadinessReporter is implemented by tool providers that know when one
// of their sources is down.
type ReadinessReporter interface {
    UnavailableSources(ctx context.Context, req ReadinessRequest) []UnavailableSource
}
```

The tool registry gathers reports from every provider that implements it, including nested registries. It sorts and de-duplicates them, so the result is deterministic.

**2. The MCP client reports servers whose listing just failed.** The key detail is that **the listing is the probe.** Genie already lists the full tool catalog early in every turn, while it assesses task complexity. The readiness report only reads the outcome of that listing, so the check adds no network calls and no latency.

**3. The reason is a fixed phrase, never the raw error.** Dial errors can contain server URLs, headers, and sometimes tokens. The model sees `could not connect or list tools` and nothing more.

**4. Once per turn, before any execution mode, the harness briefs the model.** This runs ahead of the Simple, Hybrid, and Plan paths alike. If something is down, the model gets one trusted system message:

```text
## Pre-flight check: unavailable integrations
These tool sources failed their readiness check before this task started.
Their tools are not available in this run:
- mcp server `github`: could not connect or list tools
Plan with the tools you have. Do not search for or call tools from these
sources. If the task needs one of them, complete what you can and state
which integration was unavailable. Never claim an action through an
unavailable integration succeeded.
```

Two properties matter as much as the content:

- **It costs nothing when everything is healthy.** No message is added in that case. A brief on every run would charge every run.
- **It's rendered once per turn.** Every model call in the run sees identical bytes, so the brief joins the cacheable prefix rather than breaking it.

The last sentence of the brief carries the most weight. "Never claim an action through an unavailable integration succeeded" turns a fabrication risk into a plain statement of what's missing.

## What's next

The readiness brief covers sign-in and time-out for integrations. The rest of the checklist is on the roadmap:

1. **Mask, don't remove, everywhere.** Plan mode still drops tools that exhaust their budget, and one companion tool (`wait_for_agents`) appears only after the first sub-agent spawns. Both should stay listed and return a structured "not now, use X" result. These removals guard real behavior today, so they'll change behind a benchmark run, not on instinct.
2. **Sign-out: count the instruments.** *Shipped:* every run now logs a debrief with the tools prepared, the tools used, and the *kit misses*: tools the model had to fetch through `call_tool` because the tray didn't have them. *Next:* store a tray template per task category, so the next "triage this incident" task starts with the right tools already laid out.
3. **Deeper checks.** OAuth token validity for Google and GitHub, sandbox liveness, and required binaries for coding tasks. Run them in parallel with a total limit of about 3 seconds, cached per tenant.
4. **Measure it.** Re-run the [multi-harness Terminal-Bench comparison](/blog/fair-agent-harness-benchmark-terminal-bench/) and track success rate, kit-miss rate, mid-run tool failures, cache hit rate, and time to first tool call.

## The checklist, condensed

If you run an agent harness, here's the version that fits on an index card:

- [ ] **Before the first model call:** check every integration you're about to offer. Reuse the listing you already do; don't add round-trips.
- [ ] **Lay out a core tray** sized to the task (retrieved, not exhaustive), plus one approved way to fetch more.
- [ ] **Brief the model on what's missing** and what to do about it. Keep reasons free of secrets.
- [ ] **Freeze the tray for the run.** Mask, don't remove.
- [ ] **Set a stop rule and a definition of done** before starting, not after the budget is gone.
- [ ] **Count the instruments after.** Kit misses are your best signal for building the next tray.

Surgeons didn't get safer because they became better surgeons. They got safer because the team stopped letting avoidable surprises reach the operating table. Agent harnesses can do the same, and most of it is plumbing.
