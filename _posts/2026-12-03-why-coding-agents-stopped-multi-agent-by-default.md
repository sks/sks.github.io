---
layout: post
title: "Why Coding Harnesses Stopped Building 'Multi-Agent by Default': The 15× Token Tax, Flappy Bird Write Collisions, and Reason → Probe → Delegate"
date: 2026-12-03 08:30:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 94
mermaid: true
math: true
description: "Why Claude Code, Codex CLI, Cursor, OpenHands, Cognition, and LangGraph converged away from Turn-1 multi-agent swarms toward context-engineered single-threaded loops, lightweight direct probes, and selective read-only subagent isolation."
image: /assets/images/diagrams/go-agents/reason-probe-delegate-architecture.svg
tags: [ai-agents, multi-agent, context-engineering, orchestration, architecture, go, tokenomics, benchmarking]
permalink: /blog/why-coding-agents-stopped-multi-agent-by-default/
faqs:
  - question: "Why did AI coding harnesses move away from 'multi-agent by default'?"
    answer: "Production benchmarks across Anthropic, Cognition, Cursor, and SWE-bench revealed that naive multi-agent swarms consume roughly 15x more tokens than chat (versus ~4x for a single agent), lose critical code detail across two lossy handoffs (parent brief -> child summary), confirm passed hypotheses sycophantically, and break builds when parallel writers make conflicting implicit decisions on shared types and working trees."
  - question: "If single-threaded coding loops are so effective, why spawn subagents at all?"
    answer: "Because transformer O(n^2) attention suffers from 'context rot' as raw 30-file grep sweeps, verbose test logs, and 50-tool MCP schemas pile up in a single transcript. Subagents earn their cost when used as disposable read-only compression filters—burning 15,000+ search tokens in an isolated context and returning a 1,000–2,000 token ClosureCard with exact file:line citations—or when investigating 2+ genuinely orthogonal subsystems in parallel."
  - question: "When does filesystem or CCR offload beat spawning a subagent?"
    answer: "When you have a single verbose command output (such as a 180 KB failing test log) or a large MCP tool catalog. Cursor demonstrated a 46.9% production token reduction by syncing MCP schemas and long shell outputs to scratch files so the single lead agent can grep/tail them on demand, avoiding child cold-start latency and double-handoff loss altogether."
  - question: "What is the 'Reason -> Lightweight Probe -> Selective Delegation' pattern?"
    answer: "Before spawning any subagent, the lead agent classifies discoverable repo truth vs. user preference tradeoffs, then runs 1–3 inline read-only calls (~500–1,500 tokens via glob or grep files_with_matches) to learn real package paths and candidate counts. If the trace touches <= 4 files or forms one contiguous causal chain (Handler -> Service -> Repo), the lead handles it inline; it delegates only when disposable output is large (>10K tokens) or modules are genuinely independent."
  - question: "Why do parallel write subagents fail without Git worktrees and a single lead synthesizer?"
    answer: "As Cognition documented ('Actions carry implicit decisions'), two coding workers editing separate halves of one feature invent incompatible struct fields, error contracts, or units while colliding on the same working directory. Modern harnesses synthesize one decision-complete plan in the lead agent ('Never delegate understanding') and either serialize edits or isolate parallel workers in separate 'git worktree' checkouts."
---

Every AI agent architecture slide in 2024 looked like a miniature corporate org chart.

A user prompt arrived at a **Manager Agent**, which immediately fanned out to a **Product Manager**, an **Architect**, three parallel **Coder Agents**, and a **QA Reviewer**. In five-minute conference demos on greenfield toy apps, watching six terminal panes scroll simultaneously felt like the future of software engineering.

Then the production cloud bills, SWE-bench traces, and broken working trees arrived—and over the past eighteen months, almost every serious coding harness quietly dismantled "multi-agent by default":

- **Princeton & Stanford's `mini-swe-agent`** stripped SWE-agent down to **~100 lines of Python**—one stateless `bash` tool, a 100% linear message history, and **zero subagents**—and cleared **>74% on SWE-bench Verified**, outpacing sprawling multi-agent graphs in speed, cost, and debuggability ([`SWE-agent/mini-swe-agent`](https://github.com/SWE-agent/mini-swe-agent)).
- **Anthropic's production telemetry** showed that while single-agent tool loops consume **~4× more tokens** than standard chat, multi-agent systems consume **~15× more tokens**—and early prototypes routinely spawned **50 subagents** for trivial queries or ran duplicate searches across workers ([*How We Built Our Multi-Agent Research System*](https://www.anthropic.com/engineering/built-multi-agent-research-system)).
- **Cognition (Devin)** published [*Don't Build Multi-Agents*](https://cognition.ai/blog/dont-build-multi-agents), showing how two parallel coding subagents asked to build *Flappy Bird* produced Mario-style pipe hitboxes in Worker 1 and incompatible physics and asset assumptions in Worker 2.
- **Cursor** ran production A/B tests and cut total agent token consumption by **46.9%**—not by adding more helper agents, but by writing bulky MCP tool schemas and fat shell logs to local files so *one* agent could `rg` them on demand ([*Dynamic Context Discovery*](https://cursor.com/blog/dynamic-context-discovery)).
- **CrewAI** flipped `allow_delegation` on `BaseAgent` from `True` to **`False`** by default ([`crewAIInc/crewAI`](https://github.com/crewAIInc/crewAI)) after early crews spent small fortunes ping-ponging vague sub-questions in circles, while **OpenHands V1** explicitly deprecated peer `DelegateAction` in favor of bounded, preset `TaskAction` subagents ([`OpenHands/software-agent-sdk`](https://github.com/OpenHands/software-agent-sdk)).

Earlier in [this series](/series/enterprise-ai-agents-go/), we measured this exact tension on our own SRE and AppWorld benchmarks: [single-agent beat a planner tree by 1.6× wall time on single-plane triage](/blog/single-agent-vs-multi-agent/), [Simple mode tied Plan mode on hard mutations at a fifth of the tokens](/blog/simple-vs-plan-when-to-use-which/), and in [#89](/blog/vscode-agent-harness-protocol-go-subagents/) we wired `ExecutionModeHybrid` and stateful subagents into VS Code.

Recently, we audited the prompts, source trees, and empirical papers across **ten production coding harnesses and agent frameworks**—Claude Code, OpenAI Codex CLI (`codex-rs`), Cline, Roo Code, Cursor, OpenHands V1, `mini-swe-agent`, Cognition, LangGraph `deepagents`, and CrewAI—alongside UC Berkeley's 1,600-trace **MAST** failure study ([arXiv:2503.13657](https://arxiv.org/abs/2503.13657)).

Across every team shipping to real engineers, the industry has converged on the same sharp architecture. This two-part mini-arc unpacks both the **empirical decision science** and the **clean-room Go implementation**:

1. **Part 1 (this post):** *Why Coding Harnesses Stopped Building "Multi-Agent by Default" — Context Physics, the 10-Harness Teardown, 6 Subagent Failure Modes, and `Reason → Probe → Delegate`*
2. **Part 2 (`#95`):** *[Engineering Plan Mode and Prefix-Cached `Fork` Subagents in Go — Deterministic `PlanModeGuard`, Byte-Identical `ContextFork`, and Prompt-Injection Sanitization](/blog/plan-mode-guard-context-fork-subagents-go/)*

**Key takeaways**

- **Multi-agent systems that *read* parallelize cleanly; multi-agent systems that *write* collide.** Parallelizing read-only codebase exploration works because inspection carries zero side effects. Parallelizing code edits across shared types without a decision-complete spec produces conflicting implicit assumptions.
- **Subagents are disposable-token compression filters, not miniature managers.** Spawn a subagent when intermediate search/test output exceeds `~10,000` disposable tokens you never want in the parent's KV cache—not to read three files you are about to edit anyway.
- **Externalize to the filesystem before spawning a log-reader agent.** Offloading `> 16–30 KB` tool outputs and MCP schemas to scratch files or [content-addressed `⟦ccr:sha256⟧` handles](/blog/cache-aware-context-compaction-kv-cache-ccr/) saves up to `46.9%` of tokens with zero child cold-start or double-handoff loss.
- **Never spawn blind on Turn 1; run `Reason → Lightweight Probe → Route`.** Execute `1–3` fast inline `glob`/`grep` probes (~800 tokens) to ground real package paths and candidate counts *before* deciding whether to stay inline (`<= 5` calls) or fan out.
- **Never delegate understanding.** Passing `"based on your findings, fix the bug"` or `"check if X causes the leak"` triggers sycophantic hypothesis confirmation and architectural drift. Pass neutral questions to scouts; keep synthesis in one lead loop.
{: .key-takeaways}

---

![Why Coding Harnesses Dropped Multi-Agent by Default: Context Rot vs. The 15x Coordination Tax and the Reason-Probe-Route Pipeline](/assets/images/diagrams/go-agents/reason-probe-delegate-architecture.svg)

---

## Interactive Workbench: `Reason → Probe → Route` vs. Naive Swarms

Before diving into the source code and research papers, test your intuition on four real engineering workloads below. Toggle between **Direct Inline**, **Filesystem / CCR Offload**, **Selective `Explore` / `Fork`**, and a **Naive Multi-Agent Swarm** to see how billed tokens, parent context rot, trace fidelity, and failure modes shift by task shape:

<div id="subagent-routing-sim"></div>
<script defer src="/assets/js/subagent-routing-simulator.js"></script>

---

## 1. The Physics Problem: Quadratic Context Rot vs. The 15× Handoff Tax

Every agent harness architect is trapped between two opposing physical laws of transformer inference.

### Force 1: Context Pollution ("Context Rot") Pushes You *Toward* Subagents

In a single-threaded ReAct loop, every `grep` miss, every 600-line file read that turned out to be a dead end, and every 180 KB `go test -v` stack dump appends permanently to the conversation transcript. Because self-attention scales quadratically ($O(n^2)$ pairwise interactions across context length $n$), precision degrades long before the hard 128K or 200K context limit is reached—a phenomenon Anthropic terms **context rot** ([*Effective Context Engineering for AI Agents*](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)).

Even with [90%-discounted KV-cache reads](/blog/cache-aware-context-compaction-kv-cache-ccr/), dragging `45,000` dead tokens across twenty subsequent edit turns dilutes attention over early constraints and forces premature history compaction.

### Force 2: Token Multiplication, Double-Handoff Telephone, & Implicit Write Collisions Push You *Back*

If context rot were the only force in play, you would spawn a fresh subagent for every single question. Three hard penalties stop you:

1. **The 15× Token Multiplier (and Why Coding $\neq$ Breadth-First Web Research):**
   On Anthropic's BrowseComp evaluations, **three factors explained 95% of performance variance**—and **token usage alone explained 80%**, with tool-call count and model choice explaining the remaining 15% ([*Multi-Agent Research System*](https://www.anthropic.com/engineering/built-multi-agent-research-system)). While Opus 4 Lead + Sonnet 4 Subagents beat single-agent Opus 4 by **90.2%** on *breadth-first research* (e.g., independently profiling twenty S&P 500 executives), it paid **~15× chat tokens** vs. **~4×** for a single agent. Crucially, Anthropic's own engineering report warns why software engineering is different:
   > *"Most coding tasks involve fewer truly parallelizable tasks than research, and LLM agents are not yet great at coordinating and delegating to other agents in real time."*

2. **Double-Handoff Loss & Sycophantic Hypothesis Confirmation:**
   Every fresh subagent introduces **two lossy compression seams**:

   $$\text{Parent Full Trace} \;\xrightarrow[\text{drops unstated constraints}]{\text{Handoff 1 (Prompt Brief)}}\; \text{Stateless Child} \;\xrightarrow[\text{drops subtle code couplings}]{\text{Handoff 2 (Summary)}}\; \text{Parent}$$

   Claude Code's subagent cost guidance captures an even subtler failure mode that bites SRE and debugging agents constantly: **stateless subagents are sycophantic toward framed hypotheses**. If the parent asks *"Check whether `redisPool` is causing the connection leak,"* a fresh child lacking competing context disproportionately searches for confirming evidence and reports back in the same confident register as an objective root cause.

3. **Cognition's Second Principle: Actions Carry Implicit Decisions:**
   In [*Don't Build Multi-Agents*](https://cognition.ai/blog/dont-build-multi-agents), Walden Yan distills Devin's multi-agent postmortems into two laws:
   - **Principle 1:** *Share context, and share full agent traces, not just individual messages.*
   - **Principle 2:** *Actions carry implicit decisions, and conflicting decisions carry bad results.*

   When you split *writing* a feature across two parallel subagents that cannot see each other's intermediate tool calls, Worker A implicitly chooses `RetryAfter time.Duration` and sentinel errors while Worker B implicitly chooses `RetryAfterUnix int64` and structured error wrappers. Both subagents report `"Task complete!"`, and the build explodes at integration time.

---

## 2. Inside 10 Production Coding Harnesses: How the Industry Solved It

When we inspected open-source repositories (`openai/codex`, `cline/cline`, `RooCodeInc/Roo-Code`, `OpenHands/software-agent-sdk`, `SWE-agent/mini-swe-agent`, `langchain-ai/deepagents`, `crewAIInc/crewAI`, `anthropics/claude-cookbooks`) alongside official Claude Code and Cursor engineering docs, a striking architectural convergence emerged:

| Harness / Framework | Plan Mode Mechanism | Subagent Spawn Heuristic | How It Avoids Context & Token Bloat |
|---|---|---|---|
| **Claude Code** | 5-phase read-only mode; child agents forced to inherit `plan` mode; optional **Clear Context on Plan Accept** | **5 Restraint Tests**: inline bounded work (`<=` few calls); never micro-shard; *"Never delegate understanding"* | `Explore` & `Plan` omit root `CLAUDE.md` & `git status`; **`fork`** mode reuses parent KV prefix cache (~90% cheaper) |
| **OpenAI Codex CLI (`codex-rs`)** | 3-phase conversational `plan.md`; bans 1-step plans (~40% of tasks); allows non-mutating check commands | Reserved for large multi-scope work, fresh-eyes review, or isolating verbose test logs (with child recursion off) | `fork_turns = "all"` for KV reuse; monotonic `role.rs` permission reduction; Rust `PendingSpawn` `Drop` guards |
| **Cline** | Dual `Plan`/`Act` with `<mode_notice>` tags + runtime shell command-guard + **turn-boundary stop** before `Act` | Parallel `spawn_agent` for broad onboarding & cross-cutting traces; *"small focused tasks -> ask directly"* | Strips MCP tools from subagents; supports heterogeneous models (frontier Planner $\rightarrow$ fast Act coder) |
| **Roo Code** | `Architect` mode uses regex tool filter: `edit` restricted strictly to `\.md$` files! | `Orchestrator` mode sets **`groups: []`** (zero direct read/write tools; delegates via "Boomerang" `new_task`) | Guarantees top-level orchestrator never sees raw files—but high cold-start tax limits it to large projects |
| **Cursor** | Researches $\rightarrow$ clarifies $\rightarrow$ writes editable `.cursor/plans/*.md`; *"revert git & refine plan over arguing"* | Prefers **filesystem external memory** over helper agents; parallel writes run as **ensembles in Git worktrees + Judge** | Syncing MCP schemas & long shell outputs to scratch files cut production agent tokens by **46.9%** |
| **OpenHands V1 SDK** | Cache-friendly static 3-phase `PlanningSection` writing to `.agents_tmp/PLAN.md` | **Deprecated peer `DelegateAction`** (v1.60); replaced with bounded `TaskAction` + read-only `code-explorer` | `code-explorer` runs parallel read-only terminal probes and returns concise `file:line` summaries |
| **`mini-swe-agent`** | None — pure linear `Reason -> Bash` loop | **Zero subagents** (~100 lines of Python, stateless `subprocess.run`) | Capped per-step command output in a single linear trace $\rightarrow$ **>74% SWE-bench Verified** |
| **LangGraph `deepagents`** | Middleware `write_todos` + structured planning prompt | *"Search via subagent only when **not confident** you will find the match in the first few tries"* | Supports `isolated` AND byte-identical `fork` (preserving `SystemMessage` cache + stripping `todos` reducer collisions) |

Four cross-cutting design lessons jump right off that table:

### Lesson A: Separate "Discoverable Repo Facts" from "User Preferences"
OpenAI Codex CLI's `plan.md` collaboration template draws a razor-sharp distinction between **two kinds of unknowns**:
1. **Discoverable facts** (where a struct lives, how auth middleware is wired, which test runner the repo uses): **Explore first.** Never ask the user *"Where is the router?"* Perform at least one non-mutating exploration pass before asking a single question.
2. **Preference tradeoffs** (whether rate limits should fail open or closed, whether to break an API contract): **Ask early** with 2–4 concrete options and a recommended default.

Even better, Codex explicitly bans theatrical planning on easy tasks: *"Do not make single-step plans. If a single step plan makes sense to you, the task is straightforward and doesn't need a plan."*

### Lesson B: Roo Code's `groups: []` Experiment Proves Why Zero-Tool Planners Overpay
Early hierarchical orchestrators—including Roo Code's Boomerang `Orchestrator` (`groups: []`) and our own first-generation strict `Plan` mode—forbade the root agent from calling `grep` or `view` *at all*. Every question required spawning a worker.

That design guarantees a spotless root context window, **at the price of a brutal cold-start tax on every small or medium task**. As Anthropic's `research_lead_agent.md` prompt and Claude Code's restraint rules both concluded, letting the lead agent execute **1–3 lightweight read-only probes inline** before deciding whether to delegate eliminates 80% of blind, redundant subagent spawns.

### Lesson C: Claude Code's Five Restraint Rules & "Lookups vs. Investigations"
Claude Code's subagent guidance distills hard-won production scars into five rules every harness should tattoo onto its orchestrator prompt:
1. **Inline small bounded work:** Never spawn a subagent for a few file reads, one search, or a contiguous trace you can finish in $\le 5$ tool calls.
2. **No micro-sharding:** Parallel subagents are for sizeable, orthogonal modules—never fan out four subagents on a small ticket.
3. **No redundant verification spawns:** Don't spawn a reviewer subagent for a check (`go test`, `git diff`) you can run directly in one call.
4. **Commit to delegation (*Don't peek*):** Once a background subagent is running, never `Read` or `tail` its raw output log mid-flight (which sucks raw noise into the parent context anyway) and never duplicate its `grep` calls while waiting.
5. **Distinguish Lookups from Investigations:**
   > *"Lookups: hand over the exact command. Investigations: hand over the question — prescribed steps become dead weight when the premise is wrong."*

### Lesson D: Cursor's 46.9% Discovery — Filesystem Offload Beats "Log-Reader" Subagents
Before spawning a subagent just to protect your context window from a big tool response or a 50-server MCP schema list, ask: **is this actually a multi-agent problem, or is it a missing scratchpad problem?**

When Cursor moved MCP tool schemas and oversized terminal outputs out of static prompts and into searchable local files ([*Dynamic Context Discovery*](https://cursor.com/blog/dynamic-context-discovery)), total agent token consumption dropped **46.9%**. This aligns directly with the [Content-Addressed Compaction & Retrieval (`CCR`)](/blog/cache-aware-context-compaction-kv-cache-ccr/) layer we built in `#87`: spilling a 180 KB JSON or log payload into `⟦ccr:<sha256>⟧` lets the single root agent run one `tidwall/gjson` or regex query in 4 milliseconds instead of booting a whole second LLM loop.

---

## 3. Empirical Taxonomy: The 6 Subagent Failure Modes in Coding Harnesses

UC Berkeley's **MAST** study (*Why Do Multi-Agent LLM Systems Fail?*, [arXiv:2503.13657](https://arxiv.org/abs/2503.13657)) analyzed **1,600+ execution traces** across seven multi-agent frameworks ($\kappa = 0.88$ inter-annotator agreement) and cataloged **14 distinct failure modes** across system design flaws, inter-agent misalignment, and verification/termination breakdowns.

Mapping MAST's findings onto production coding harnesses reveals the **six recurring subagent anti-patterns**—and the exact engineering mechanism that kills each one:

| # | Subagent Anti-Pattern | What Happens in the Trace | Production Harness Fix |
|---|---|---|---|
| **1** | **Blind Turn-1 Decomposition** | Root spawns 4 subagents on Turn 1 before knowing repo language, directory layout, or real symbol names. Briefs are vague; workers search the wrong dirs. | **Lightweight Direct Probe Gate**: Root runs `1–3` inline `glob`/`grep` calls first (*"if you cannot write a clear brief, you do not understand the task well enough"*). |
| **2** | **Overlapping Sweeps & Parent "Peeking"** | Two workers `grep` the same packages (Anthropic's chip-shortage bug), OR an impatient parent `cat`s the background child's raw log mid-run. | Non-overlapping directory scopes per worker (`internal/auth/` vs `internal/billing/`) + strict **"Don't peek / Don't duplicate"** prompt & tool guardrails. |
| **3** | **"Flappy Bird" Write Collisions** | Parallel write workers invent incompatible struct signatures or overwrite each other's uncommitted working tree (`gofmt`, `go.mod`). | **Read-Parallel, Write-Serial (or Worktree-Isolated)**: Lead writes one decision-complete spec; parallel writers must mount isolated `git worktree` checkouts. |
| **4** | **Double-Handoff Telephone & Sycophancy** | Parent summarizes context $\rightarrow$ child summarizes code; framing a hypothesis (*"is X broken?"*) biases the stateless child into confirming X. | Pass **neutral questions + raw error receipts**, never unverified conclusions; use KV-cached **`fork`** when full prior trace matters; return `file:line` citations. |
| **5** | **15× Cold-Start & Straggler Tax** | Spawning $K$ subagents pays $K \times (\text{AGENTS.md} + 45\text{ MCP tools})$ cold prefill and blocks wall time on the slowest straggler worker. | Strip `AGENTS.md` and unused MCP schemas on `explore` (`ContextIsolated`); share byte-identical prefix cache on `fork` (`ContextFork`); cap `MaxTurns` at `15–20`. |
| **6** | **Hallucinated / Scratch Completion** | Worker claims *"Implemented feature and all tests pass"* when edits landed in `/tmp` or a subset test skipped compilation ([see `#89`](/blog/vscode-agent-harness-protocol-go-subagents/)). | **"Trust but verify"** deterministic exit gates: inspect actual `git diff --stat` and exit codes before closing SQLite `todos` ([Is the Task Actually Done?](/blog/is-the-task-actually-done/)). |

---

## 4. The Canonical Control Loop: `Reason → Lightweight Probe → Selective Delegation`

Putting all ten harnesses together yields a four-stage control loop that replaces both rigid single-agent monoliths and naive Turn-1 swarms:

```mermaid
flowchart TD
    U["User Coding / Triage Request"] --> R["1. REASON: Classify Unknowns<br/>• 1-step obvious fix? Skip Plan Mode<br/>• Repo truth unknown? Probe first<br/>• Product preference unknown? ask_user"]
    R --> P["2. LIGHTWEIGHT DIRECT PROBE (Inline)<br/>1–3 fast read-only calls: glob / grep(files_with_matches)<br/>(~500–1,500 tokens in root loop)"]
    P --> G{"3. ROUTE BY FOOTPRINT<br/>&amp; TOPOLOGY"}

    G -- "≤ 4 files · ≤ 5 calls<br/>Contiguous causal chain" --> L1["Stay Inline in Lead Agent<br/>view → edit → go test<br/>(Zero handoff loss · 1×–4× cost)"]
    G -- "1 fat output (&gt;16 KB)<br/>Logs / JSON / MCP catalog" --> L2["Filesystem / CCR Offload<br/>⟦ccr:sha256⟧ + gjson / rg<br/>(-46.9% tokens · 0 spawns)"]
    G -- "≥ 2 orthogonal modules<br/>&gt;10K disposable search tokens" --> L3["Spawn Read-Only Subagents<br/>• Cold scope → lean explore<br/>• History-aware → KV-cached fork"]
    G -- "Parallel implementation<br/>with disjoint write sets" --> L4["Lead Synthesizes Spec First<br/>Dispatch general-purpose workers<br/>in isolated git worktrees"]

    L3 --> S["4. CENTRALIZED SYNTHESIS<br/>Lead integrates ClosureCards (file:line + dead ends),<br/>owns architecture &amp; final verification"]
    L4 --> S
    style L1 fill:#e8f3ee,stroke:#1f6f50,stroke-width:2px
    style L2 fill:#f4f8fc,stroke:#1e4e68,stroke-width:2px
    style L3 fill:#f4f8fc,stroke:#1e4e68,stroke-width:2px
    style L4 fill:#fff8eb,stroke:#b57c1e,stroke-width:2px
    style S fill:#e8f3ee,stroke:#1f6f50,stroke-width:2px
```

### The Production Routing Matrix

Embed this exact four-way boundary into both your root orchestrator prompt and your subagent tool description:

| Dimension | Handle Inline (`grep`/`glob`/`view`) | Filesystem / CCR Offload (`⟦ccr:...⟧`) | Spawn `explore` (`ContextIsolated`) | Spawn `fork` (`ContextFork`) | Spawn `worker` (`worktree: true`) |
|---|---|---|---|---|---|
| **Expected Tool Calls** | **1–5 calls** | **1–3 queries** over a spilled artifact | **6–20 calls** per module | **5–15 calls** needing prior chat context | **10–30 calls** executing an explicit spec |
| **Task Topology** | Contiguous causal trace (`Handler → Service → Repo`) | Single verbose command or large JSON/log payload | **$\ge 2$ orthogonal** unfamiliar subsystems | Side-quest audit (*"verify ship-readiness"*, *"triage suite"*) | Independent module with **disjoint write set** |
| **Disposable Token Load** | `< 4,000` tokens you *want* in working memory for edits | `16 KB – 5 MB` raw tool output | `> 10,000` tokens of search misses & dead-end files | High raw output tied to active design thread | Full edit / compile / test retry loops |
| **Startup Context Cost** | `0` (already in root) | `0` (in-process LRU / disk file) | **Ultra-lean** (omits `AGENTS.md` & MCP schemas) | **~90% KV-cached** (byte-identical parent prefix) | Scoped worktree + explicit `file:line` brief |

Notice the qualitative question sitting underneath the entire table: **"Will I need these intermediate bytes in working memory two turns from now?"**
- If you are reading `validator.go` because you are about to patch line 142 of `validator.go`, delegating that read to a subagent is pure waste—you will have to read `validator.go` again yourself anyway before calling `edit`.
- If you are grepping 38 packages to find which three callers still pass a deprecated `v1.Token` flag, `92%` of those file reads are **disposable scaffolding**. Burning them inside lean read-only `explore` subagents—and getting back three `file:line` citations—keeps your root KV cache razor-sharp for the entire session.

---

## What Comes Next: Turning Heuristics into Deterministic Go Middleware

Prompt heuristics alone degrade over 20-turn sessions. Tell an LLM *"Please don't edit source files during Plan Mode"* or *"Please pass clean prefixes to forked subagents,"* and eventually a long debugging turn will violate both: mutating a `.go` file via an unquoted Bash heredoc during planning, or prepending a helper string to `SystemMessage` that silently busts 50,000 tokens of KV cache.

In **[Part 2 (`#95`): Engineering Plan Mode and Prefix-Cached `Fork` Subagents in Go](/blog/plan-mode-guard-context-fork-subagents-go/)**, we build the five concrete Go runtime mechanisms that enforce this architecture deterministically:
1. **`PlanModeGuard` + `ClearContextOnPlanAccept`** (combining `mvdan.cc/sh/v3/syntax` AST shell checks, regex-scoped plan artifacts, turn-boundary stops, and wiping exploration noise on plan approval),
2. **Turn-1 Probe & Context-Headroom Routing Gates**,
3. **Lean `ContextIsolated` (`Explore`) vs. Byte-Identical `ContextFork`** (~90% KV-cache hits without `SystemMessage` mutation),
4. **Bounded `ClosureCard` Handoffs + Subagent Prompt-Injection Output Scanning**, and
5. **Cancellation-Safe `errgroup` Drop Guards + Single-Writer Git Worktree Isolation**.

---

## Related reading

- **Next in this mini-arc (`#95`):** [Engineering Plan Mode and Prefix-Cached `Fork` Subagents in Go: Deterministic `PlanModeGuard`, Byte-Identical `ContextFork`, and Prompt-Injection Sanitization](/blog/plan-mode-guard-context-fork-subagents-go/)
- **VS Code Harness & Stateful Subagents (`#89`):** [Building a Native VS Code Agent Harness in Go: Agent Host Protocol (`AHP`), Typed Subagent Archetypes, and Stateful Idle Follow-Ups](/blog/vscode-agent-harness-protocol-go-subagents/)
- **KV-Cache & CCR Foundations (`#87`):** [Cache-Aware Context Compaction: Keeping LLM KV-Cache Prefixes Byte-Stable While Replacing Truncation with CCR Handles](/blog/cache-aware-context-compaction-kv-cache-ccr/)
- **Earlier Orchestration Benchmarks:** [Single-Agent vs Multi-Agent Orchestration: How to Choose (`/blog/single-agent-vs-multi-agent/`)](/blog/single-agent-vs-multi-agent/) · [Simple vs Plan: When to Use Which](/blog/simple-vs-plan-when-to-use-which/) · [Hierarchical vs Single-Agent on a Dual-Part Observability Job](/blog/plan-mode-merits-demerits-observability/) · [Multi-Agent Handoff Testing](/blog/multi-agent-handoff-testing-context-loss/)

---

**Acknowledgments.** Built with the [StackGen Aiden team](/about/) — the engineers behind the agent runtime and platform this series describes.

---

> 🚀 **We're building AI-powered site reliability engineering (SRE) at StackGen.** If you're tired of 3 AM pages and want AI agents that triage incidents, run diagnostics, and draft root cause analysis (RCA) reports — check out [ai.stackgen.com](https://ai.stackgen.com) and try our new SRE offering.
