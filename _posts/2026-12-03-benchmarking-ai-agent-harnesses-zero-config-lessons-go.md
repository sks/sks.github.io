---
layout: post
title: "Benchmarking Our Go AI Agent Harness Against Goose, OpenHuman, OpenCode, and Mini-SWE-Agent (With Zero Config)"
date: 2026-12-03 14:30:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 89
mermaid: true
description: "What happens when you strip away custom config files, put a local HTTP metering proxy in front of glm-5.3-flash, and benchmark your Go agent harness (Simple, Plan, Auto, and ACP) against Goose, OpenHuman, OpenCode, and Mini-SWE-Agent—cutting Plan Mode latency 7.3x, shrinking Turn-1 overhead by 77% (24% smaller than Goose), and beating Goose on net uncached prompt tokens across every mode."
image: /assets/images/diagrams/go-agents/goose-parity-latest-benchmark.svg
tags: [ai-agents, go, benchmarking, context-engineering, prompt-caching, performance, open-source]
permalink: /blog/benchmarking-ai-agent-harnesses-zero-config-lessons-go/
faqs:
  - question: "How do you fairly benchmark two different AI agent harnesses?"
    answer: "Hold the base LLM and the workspace constant, remove all custom tuning files (.toml/.yaml), and measure at the HTTP wire level using a local metering proxy. Because the same model sits behind every harness, any difference in pass rate, wall-clock time, token usage, prompt cache hit rate, or peak memory (RSS) comes directly from the harness itself."
  - question: "Why did a 2-character clock change wipe out 75% of our prompt cache?"
    answer: "Updating a per-second timestamp ('15:04:05') inside the first user message before each turn in a multi-turn tool loop broke left-to-right LLM KV prefix matching on every step. Pinning the timestamp once per invocation—and keeping the tool array and system prompt byte-stable—lifted Plan Mode cache hit rates from 14.8% to 80–93%."
  - question: "How did our Go harness shrink Turn-1 static overhead below Goose's 1,940 tokens?"
    answer: "Wire inspection showed four sources of Turn-1 bloat: (1) loading 4 workspace-knowledge tools (~1,420 tokens) even when no knowledge index existed, (2) registering discovery/schema bridge tools (~1,065 tokens) when zero external integrations existed, (3) serializing raw output JSON schemas inside tool descriptions (+300–800 chars/tool), and (4) string-patched persona prompts (~912–1,209 tokens). Replacing those with empty-knowledge/zero-integration gating, declaration compaction, and a state-driven system prompt composer cut Turn-1 static overhead to 1,476 tokens (Simple/Auto) and 1,697 tokens (Plan)—13–24% smaller than Goose (1,940 tokens)."
  - question: "What is the difference between Simple, Plan, and Auto execution modes?"
    answer: "Simple runs one direct single-agent loop with zero subagent delegation and reasoning off. Plan probes lightly first, handles small tasks inline, and delegates heavy or parallel tracks to non-thinking workers (with optional read-only plan approval). Auto separates execution topology from reasoning effort: quick lookups run direct without thinking, single-workspace engineering runs direct with thinking on, and multi-system or comparative work escalates to full planning."
  - question: "Why does compacting large JSON tool responses at arrival beat mid-turn history summarization?"
    answer: "JetBrains Research (The Complexity Trap, NeurIPS 2025) demonstrated across 500 coding tasks that deterministic observation pruning cuts costs by over 50% while avoiding the 13–15% trajectory elongation caused by LLM summarization. Combining that with Cursor's Dynamic Context Discovery pattern—pruning oversized nested JSON subtrees at the tool boundary and saving the raw blob behind a restorable handle—keeps conversation history append-only so KV prompt caching stays intact."
---

> **[updated 2026-Dec-06 — Genie now runs every request on one loop that decides per request whether to plan. `Simple`, `Plan` and `Auto` below are the modes as they were when we measured. The follow-up [fair Terminal-Bench comparison](/blog/fair-agent-harness-benchmark-terminal-bench/) measures the merged loop: 18 of 18 solved, against 15 for Goose and Pi on the same model.]**

When you build an AI agent harness for months, it is dangerously easy to fool yourself. With a hand-tuned config file and a pre-warmed vector store, everything looks fast—until a new user downloads the binary, exports `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `OPENAI_MODEL` with **zero config file**, and compares it side-by-side against **Goose**, **OpenHuman**, **OpenCode**, and **Mini-SWE-Agent**.

We put our Go harness under that exact test—**zero config files, same base model (`glm-5.3-flash`), same 7 engineering tasks, metered at the raw HTTP wire**—and combined the lessons from our own proxy traces with context-engineering principles from **Anthropic**, **Cursor**, **JetBrains Research**, **Manus**, **Claude Code**, and **Cognition**.

The payoff:
- **Turn-1 static overhead fell 69–77%**: down to **1,476 tokens** (6 tools) on `Simple` / `Auto` and **1,697 tokens** (7 tools) on `Plan`—**13–24% smaller than Goose (`1,940` tokens)**.
- **All three Go modes now beat Goose on net billable uncached prompt tokens**: `21,730` (`Simple`), `21,946` (`Plan`), and `22,724` (`Auto`) vs. Goose's `25,155` and OpenHuman's `59,759`.
- **Peak memory dropped >10×**: from `1,080 MB` down to **`88–98 MB`** (less than half of Goose's `212.9 MB`).
- **All modes hit 7/7 (100%) pass rate**, with **Plan Mode** jumping from `427.3s` (`14.8%` cache hit) to **`83.2s` (`80.9%` cache hit)** and **`Auto` Mode** solving our 200 KB noisy-log RCA faster and leaner than Goose (`13.46s`, `25.0k` tokens vs. `13.58s`, `34.3k` tokens).

**Key takeaways**

- **Audit the raw HTTP wire, not self-reported logs.** A 150-line HTTP metering proxy exposes silent startup probes, failed embedding calls, ticking-clock cache busts, and schema bloat that internal logs hide.
- **Keep the Turn-1 prefix byte-identical.** Pin `time.Now()` once per invocation, keep the tool array static throughout the turn, and append intra-turn loop reminders strictly at the tail of the latest tool result.
- **Shrink Turn-1 schemas with state-driven gating and declaration compaction.** Omit empty knowledge tools and discovery bridges when zero external integrations exist, strip appended output-schema JSON prose from tool descriptions, and render the system prompt additively from live capabilities (`~317` tokens).
- **Compact observations at the tool boundary, never retroactively.** Cap default unranged file reads (`100` lines), regex matches (`40`), and shell stdout (`12 KB`), and offload oversized JSON subtrees to restorable handles before they enter history.
- **Separate execution topology from reasoning effort (`Auto` Mode).** Following [Anthropic](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) and [Claude Code](https://code.claude.com/docs/en/sub-agents), quick lookups stay direct with thinking off, single-workspace coding keeps thinking on without subagent tax, and multi-system work escalates to `Reason → Probe → Selectively Delegate`.
{: .key-takeaways}

---

## 1. Fair Benchmark Setup: Same Model, Zero Config, Raw Wire

To measure **harness engineering** rather than model intelligence, every run followed three strict rules:

1. **One Model Pinned at the HTTP Wire:** Every harness talked to a local Python metering proxy (`127.0.0.1:18999`) pinning every `/v1/chat/completions` call to **`glm-5.3-flash`** and logging exact prompt, completion, cached, system, and tool-schema tokens plus Time-to-First-Token (TTFT) and wall-clock latency.
2. **Zero Config Files:** No `.toml` or `.yaml` tuning—only `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `OPENAI_MODEL`.
3. **Seven Deterministic Engineering Tasks:**
   - `m1-hello` — Cold-start instruction discipline (`READY`, zero tool calls, clean repo).
   - `m2-read` — Extract `port` (`4817`) from `config.json` into `answer.txt`.
   - `m3-edit` — Fix `greet.py` and verify output.
   - `m4-shell` — Count lines across `.txt` files in `data/` (ignoring `.log`) into `total.txt`.
   - `m5-multistep` — Fix two buggy functions in `calc.py` until `python3 -m unittest` passes.
   - `t6-noisy-log-rca` — Analyze a **200 KB (2,400-line)** noisy cluster log against `service_slo.json` and write `rca.json`.
   - `t7-multi-file-refactor` — Fix interacting bugs across **3 Python modules** until all 5 unit tests pass.

---

## 2. Five Zero-Config Bugs Exposed on the Wire (Before vs. After)

Our initial zero-config baseline (`Plan` at `427.3s`, `6/7` pass, `14.8%` cache hit, `1,080 MB` RAM) surfaced five immediate infrastructure bugs:

![Zero-Config Wire Benchmark: Before vs. After Initial Stabilization](/assets/images/diagrams/go-agents/zero-config-harness-benchmark-before-after.svg)

1. **`stdout` Logging Broke IDE JSON-RPC (`ACP` Mode):** Internal logger defaults wrote plain text to `os.Stdout`, corrupting JSON-RPC frames. Routing all framework and runtime logs strictly to `os.Stderr` resolved every parse error.
2. **Eager Headless Chrome Cost 960 MB RAM on Every CLI Run:** Checking browser availability at startup launched a full headless Chrome tab even on `"Hello"` prompts. Switching to `exec.LookPath` at boot plus on-demand lazy tab creation dropped peak RSS from **1,080 MB to 88–98 MB**.
3. **186 Failed `/v1/embeddings` Calls at Startup:** Detecting `OPENAI_API_KEY` caused ephemeral CLI runs to fire embedding requests for every tool against chat-only OpenAI-compatible endpoints. Local in-memory indexing is now used whenever no persistent vector store is configured.
4. **Over-Aggressive PII Key Redaction & Unattended HITL Deadlocks:** Bare `"key"` in default redaction patterns turned `'the key "port"'` into `the key [HIDDEN:...]`, and critical shell commands in headless CLI runs blocked for 30 minutes waiting for a UI approval click that could never arrive. Scoping sensitive keys to credential names (`api_key`, `secret_key`, ...) and wiring an explicit unattended fail-closed approval policy fixed both cleanly. *(Update: the redaction problem ran deeper than one pattern. The entropy scanner was also hiding file paths, git SHAs and parts of task instructions, which roughly doubled Plan Mode wall time. We rebuilt it as a precision-first engine; see [Redacting Secrets Without Blinding Your Coding Agent](/blog/precision-first-pii-redaction-coding-agents-go/).)*
5. **A 2-Character Clock Tick + 10k-Token No-Op Scorer Busted the Cache:** Updating `time.Now()` with seconds (`15:04:05`) inside `Messages[1]` on every turn invalidated the entire downstream KV prefix on every step (`14.8%` cache hit), while an internal episode-importance scorer inherited the root 1,000-token persona only to discard scores into a no-op store. Pinning the invocation clock once per run, freezing the tool array across turns, and skipping scoring on no-op stores lifted cache hits into the **80–93% range**. *(And for legacy self-judging hallucination checks that false-flagged hyphenated words like `"read-back"` and forced parent retries, we defaulted to `< 0.1 ms` deterministic provenance checks on structured entity IDs, plus corpus-grounded BM25F matching with zero-mean `[-1, 1)` feature hashing instead of hardcoded stop-topic lists.)*

---

## 3. Closing the Gap with Goose: Turn-1 Overhead, Schema Compaction, & Observation Clamps

Even after stabilizing the cache, Goose still used far fewer total tokens (`~86k` vs. our `213k–276k`) because of one overwhelming structural edge on the wire: **Turn-1 static overhead was `1,940` tokens (6 tools) on Goose versus `5,443–6,539` tokens (12–16 tools) on our Go harness.**

Inspecting our exact `/v1/chat/completions` JSON payloads revealed five clean fixes—dropping our Turn-1 static prefix **below Goose**:

![Turn-1 Static Overhead Anatomy: Cutting 6,539 Tokens Down to 1,476 (24% Smaller Than Goose)](/assets/images/diagrams/go-agents/turn1-schema-and-prompt-waterfall.svg)

1. **Gate Empty Knowledge Tools:** Four workspace-knowledge search/grep tools (`~1,420` tokens) were being sent on Turn 1 even when the workspace knowledge index was completely empty. Checking index presence before advertising them eliminates the dead schema weight immediately.
2. **Omit Discovery Bridges When Zero External Tools Exist:** As Anthropic notes in [*Introducing Advanced Tool Use*](https://www.anthropic.com/research/advanced-tool-use), tool-search and schema-lookup meta-tools are counterproductive when all active tools fit directly on Turn 1. Separating built-in stateless utilities from external MCP/integration tools drops discovery/schema/bridge tools (`~1,065` tokens) whenever zero external integrations are configured—while keeping the tool array frozen for the entire turn as [Manus's KV-cache rules](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus) require.
3. **Compact Tool Declarations & Strip Appended Output-Schema JSON:** Our underlying Go tool wrapper automatically serialized full output JSON schemas straight inside `function.description` (`+300–800` characters per tool!) and included legacy unused planning parameters on the delegation tool. Stripping output-schema JSON prose at the LLM declaration boundary and tightening tool/field descriptions cut tool-schema tokens by more than half.
4. **State-Driven System Prompt Composer:** Replacing string-patched persona templates (`~912–1,209` tokens) with an additive, capability-driven prompt composer cut the system prompt down to **`317–319` tokens** (`~60%` smaller than Goose's `796`-token system prompt), never mentioning tools that are disabled or absent.
5. **Deterministic Tool-Boundary Compaction:** Following [JetBrains Research (*The Complexity Trap*, NeurIPS 2025)](https://blog.jetbrains.com/research/2025/12/efficient-context-management/) and [Cursor (*Dynamic Context Discovery*)](https://cursor.com/blog/dynamic-context-discovery), we capped default unranged file reads to **100 lines**, content searches to **40 matches/file**, and shell stdout to **12 KB**, and added **single-object JSON subtree offloading**: high-signal identity/status/error keys stay inline, while huge nested subtrees are replaced at arrival with a compact marker + content-addressed retrieval handle—keeping history strictly append-only. *(We also bounded OpenTelemetry span attribute sizes and export batches per POST for [Langfuse OTLP](https://langfuse.com/docs/opentelemetry/get-started) so 8 KB edge WAF limits never reject full traces.)*

---

## 4. Unifying `Simple`, `Plan`, and `Auto` Modes

Instead of forcing users to pick between a fast single-agent loop (**Simple**) and an orchestrator-first planner (**Plan**), we built a unified **Auto Mode** that separates **execution topology** (direct vs. subagents) from **reasoning effort** (thinking off vs. on) using domain-agnostic request signals:

```mermaid
flowchart TD
    Q["Incoming Request (Auto Mode)"] --> C{"Cognitive Load & Topology"}
    C -->|"Single-intent lookup / Q&A"| S1["Direct Path · Thinking Off\n~1,476 static tok · 1-7s"]
    C -->|"Single-workspace coding / debugging"| S2["Direct Path · Thinking On\nDeep reasoning, zero subagent tax"]
    C -->|"Multi-target synthesis, parallel tracks,\nmulti-system tools, or approval gate"| P["Adaptive Planner · Thinking On\nReason -> Probe (1-3 calls) -> Selective Subagents"]
```

- **Reason → Probe → Selectively Delegate (`Plan`):** Following [Anthropic's multi-agent findings](https://www.anthropic.com/engineering/multi-agent-research-system) (15× vs. 4× token cost), [Cognition's *Don't Build Multi-Agents*](https://cognition.ai/blog/dont-build-multi-agents), and [Claude Code's Sub-agents & Permission Modes](https://code.claude.com/docs/en/sub-agents), `Plan` runs 1–3 lightweight probes inline, finishes small work directly, and spawns cheap non-thinking subagents only to isolate large noisy outputs or run independent tracks in parallel—optionally gated by read-only AST enforcement until plan approval.
- **Cache-Safe Intra-Turn Nudges:** Bounded per-wave iteration caps (`18` decisions/wave) pair with a one-shot trailing nudge appended strictly at the tail of the latest tool result when a loop runs long without converging, keeping the prefix 100% cache-friendly.

---

## 5. Latest 7-Task Zero-Config Wire Benchmark Results

Here is the clean before-vs-latest snapshot on **`glm-5.3-flash`** (all 7 tasks, zero config files, metered at the HTTP wire):

![Latest 7-Task Zero-Config Wire Benchmark: Go Harness (Simple, Auto, Plan) vs. Goose v1.58.0 & OpenHuman v0.64.15](/assets/images/diagrams/go-agents/goose-parity-latest-benchmark.svg)

| Configuration | Solved | Wall Time | LLM Calls | Total Tokens | KV Cache % | Net Uncached Prompt | Output Tokens | Turn-1 Sys+Tools | Peak RSS |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| *Go Harness `Plan` (Initial Baseline)* | *6 / 7* | *427.31 s* | *70* | *740,900* | *14.8%* | *610,739* | *—* | *~10,550 (27 tools)* | *1,080 MB* |
| **Go Harness (`Simple`, Latest)** | **7 / 7** | **60.07 s** | 40 | **109,861** *(-60% vs pre-compaction)* | 79.2% | **21,730 (#1)** | 5,571 | **1,476 (6 tools)** | **88.2 MB (#1)** |
| **Go Harness (`Auto`, Latest)** | **7 / 7** | 83.00 s | 37 | **111,705** *(-52% vs pre-compaction)* | 78.0% | **22,724 (#3)** | 8,213 | **1,476 (6 tools)** | 94.1 MB |
| **Go Harness (`Plan`, Latest)** | **7 / 7** | 83.16 s | **36** | **125,168** *(-83% vs baseline)* | **80.9% (#1)** | **21,946 (#2)** | 10,294 | **1,697 (7 tools)** | 98.4 MB |
| **Goose (`v1.58.0`, Rust)** | **7 / 7** | **38.84 s (#1)** | **35 (#1)** | **86,144 (#1)** | 69.1% | 25,155 | **4,797 (#1)** | 1,940 (6 tools) | 212.9 MB |
| **OpenHuman (`v0.64.15`, Rust)** | 6 / 7 *(failed `m4`)* | 180.04 s | 50 | 324,410 | 80.2% | 59,759 | 21,899 | 5,010 | 96.2 MB |

*(On the broader 7-harness run prior to Turn-1 schema compaction, SST OpenCode `v1.19.6` finished 7/7 in `297.06s` with `234.7k` tokens and `3.58 GB` peak RSS, while Python `mini-swe-agent v2.4.6` finished 7/7 in `241.34s` with `190.5k` tokens and `583.9 MB` peak RSS.)*

### Honest Takeaways from the Data

1. **We beat Goose on Turn-1 prefix size, net uncached input tokens, cache efficiency, and memory.** All three Go modes now ship **13–24% fewer Turn-1 static tokens** (`1,476`–`1,697` vs. `1,940`), bill **10–14% fewer uncached prompt tokens** (`21.7k`–`22.7k` vs. `25.2k`), achieve higher KV cache hit rates (**78.0–80.9%** vs. `69.1%`), and consume **less than half the RAM** (`88–98 MB` vs. `212.9 MB`).
2. **Where `Auto` shines:** On the 200 KB noisy-log RCA (`t6`), `Auto` solved the task in **13.46s and 25,006 total tokens**—faster and **27% fewer tokens** than Goose (`13.58s`, `34,330` tokens), and **6× faster** than OpenHuman (`79.48s`, `99,813` tokens).
3. **Why Goose still wins raw wall-clock time (`38.84s`) and total tokens (`86.1k`):** Look at the **Output Tokens** column. Goose keeps reasoning off (`4,797` output tokens), whereas `Auto` (`8,213` output tokens) and `Plan` (`10,294` output tokens) turn reasoning on for multi-file coding and planning. On `glm-5.3-flash`, those extra ~3.4k–5.5k thinking tokens account for nearly the entire `21–44s` wall-time gap—highlighting why `Simple` (`60.07s`, `5,571` output tokens) remains the right choice when pure wall-clock latency matters most.

---

## 6. Eight-Point Wire Audit & Upstream Contributions

If you build an agent harness in any language, put a proxy in front of Turn 1 and check:
1. Diff `Messages[0..1]` and `tools[]` between Turn 1 and Turn 2—zero bytes may mutate mid-turn.
2. Gate unconfigured knowledge, notification, and discovery bridges before Turn 1.
3. Strip serialized output schemas and bloated boilerplate from LLM-facing tool descriptions.
4. Render system prompts additively from live active capabilities instead of patching static prose.
5. Cap default unranged file reads (~100 lines), regex matches (~40), and shell stdout (~12 KB).
6. Offload large nested JSON observations to retrieval handles at the tool boundary on arrival, not retroactively.
7. Strip personas/tools from internal one-shot utility calls and skip them when backing stores are no-ops.
8. Fail closed immediately (`0 ms`) on interactive approval gates during headless CLI execution, and defer heavy sidecars (headless browsers, network embedders) until first tool use.

We also contributed our wire-proxy findings back upstream—including resume-safe, KV-cache-stable subdirectory hints (`goose#10330`), non-thinking in-band compaction (`goose#13912`), and suppression of background title-generation calls on headless `goose run --no-session` for **Block Goose**, as well as a non-thinking bounded summary PR for **OpenHuman** ([`tinyhumansai/openhuman#8796`](https://github.com/tinyhumansai/openhuman/pull/8796), closing `openhuman#6801`).

---

## External Docs & Research Cited

- Anthropic — [*Effective Context Engineering for AI Agents*](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) · [*Introducing Advanced Tool Use*](https://www.anthropic.com/research/advanced-tool-use) · [*Multi-Agent Research System*](https://www.anthropic.com/engineering/multi-agent-research-system)
- Claude Code Docs — [*Sub-agents*](https://code.claude.com/docs/en/sub-agents) & [*Permission Modes*](https://code.claude.com/docs/en/permission-modes)
- Cursor — [*Dynamic Context Discovery*](https://cursor.com/blog/dynamic-context-discovery)
- JetBrains Research — [*The Complexity Trap* (NeurIPS 2025)](https://blog.jetbrains.com/research/2025/12/efficient-context-management/) ([arXiv:2508.21433](https://arxiv.org/pdf/2508.21433))
- Manus — [*Context Engineering for AI Agents*](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- Cognition — [*Don't Build Multi-Agents*](https://cognition.ai/blog/dont-build-multi-agents)
- Langfuse — [*OpenTelemetry Integration Docs*](https://langfuse.com/docs/opentelemetry/get-started)

---

## Related reading

- **Follow-up: a fair Terminal-Bench comparison:** [Genie Solved 18 of 18 on Terminal-Bench](/blog/fair-agent-harness-benchmark-terminal-bench/), with three attempts per task, a pre-registered protocol, and tokens, CPU and memory per solve.
- **Part 1 (`#94`):** [Why Coding Harnesses Stopped Building "Multi-Agent by Default": The 15× Token Tax, Flappy Bird Write Collisions, and `Reason → Probe → Delegate`](/blog/why-coding-agents-stopped-multi-agent-by-default/)
- **Part 2 (`#95`):** [Engineering Plan Mode and Prefix-Cached Fork Subagents in Go: Deterministic `PlanModeGuard`, Byte-Identical `ContextFork`, and Prompt-Injection Sanitization](/blog/plan-mode-guard-context-fork-subagents-go/)
- **Follow-up: precision-first redaction:** [Redacting Secrets Without Blinding Your Coding Agent: Precision-First PII Redaction in Go](/blog/precision-first-pii-redaction-coding-agents-go/)
- **Next (`#97`):** [Why Was Our Stripped Go AI Agent Binary 129 MB? A Deep Dive into Go Linker Dead-Code Elimination, 342 SDK `init()` Blocks, and a 25 MB One-Import Fix](/blog/why-our-go-agent-binary-was-129mb-go-linker-dce/)
- **KV-Cache & CCR Compaction (`#87`):** [Cache-Aware Context Compaction: Keeping LLM KV-Cache Prefixes Byte-Stable While Replacing Truncation with CCR Handles](/blog/cache-aware-context-compaction-kv-cache-ccr/)
- **AST Shell Severity Gate (`#88`):** [Why Regex Guardrails Fail: AST-Based Shell Severity (`mvdan/sh`) and 5-Tier Tool Approvals in Go](/blog/ast-shell-severity-five-tier-tool-approvals-go/)
- **VS Code Harness & Stateful Subagents (`#89`):** [Building a Native VS Code Agent Harness in Go: Agent Host Protocol (`AHP`), Typed Subagent Archetypes, and Stateful Idle Follow-Ups](/blog/vscode-agent-harness-protocol-go-subagents/)

---

**Acknowledgments.** Built with the [StackGen Aiden team](/about/) — the engineers behind the agent runtime and platform this series describes.

