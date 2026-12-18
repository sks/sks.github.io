---
layout: post
title: "Cache-Aware Context Compaction: Keeping LLM KV-Cache Prefixes Byte-Stable While Replacing Truncation with CCR Handles"
seo_title: "Cache-Aware Context Compaction for LLM Agents (KV Cache)"
date: 2026-11-20 09:00:00 -0800
last_modified_at: 2026-12-03 13:35:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 80
mermaid: true
math: true
description: "Why mid-turn dynamic tool filtering and system-prompt memory injection silently bust LLM KV-caches, and how we cut agent token usage 2.6x in our Go agent runtime (built on trpc-agent-go) with byte-stable tool prefixes, ephemeral memory injection, and content-addressed ⟦ccr:sha256⟧ compaction handles."
image: /assets/images/diagrams/go-agents/kv-cache-prefix-ccr-architecture.svg
tags: [ai-agents, go, prompt-caching, context-engineering, runtime, trpc-agent-go, performance, tokenomics]
permalink: /blog/cache-aware-context-compaction-kv-cache-ccr/
faqs:
  - question: "Why does dynamic mid-turn tool filtering break LLM prompt caching?"
    answer: "Modern LLM APIs (Anthropic cache_control, OpenAI prompt_cache_key, Gemini context caching) match KV-cache prefixes strictly left-to-right starting with the tool declarations and system prompt. If your runtime shrinks Request.Tools from 42 tools to 14 on Turn 2, or toggles subagent companion tools in and out mid-run, the prefix hash changes at byte 0 and invalidates 100% of the cached conversation history downstream."
  - question: "When should an agent runtime shrink Request.Tools versus keeping it fixed?"
    answer: "Gate tool-surface shrinking on provider capability. On cache-capable frontier providers where cached input tokens enjoy a 75–90% discount, keep Request.Tools deterministically sorted and byte-identical across every turn of a session. Only run mid-turn tool shrinking on local or non-caching endpoints (such as small local Ollama models) where raw context window size is the bottleneck and no prefix cache exists."
  - question: "What is Content-Addressed Compaction & Retrieval (CCR) for agent tool outputs?"
    answer: "Instead of slicing a 180 KB tool output at 4 KB and appending '[omitted content not recoverable]', a CCR middleware hashes the full payload into a bounded expirable LRU + artifact store, places a compact structural summary and a ⟦ccr:<sha256>⟧ handle into the transcript, and gives the agent zero-LLM read-only tools (tool_result_query using tidwall/gjson or BM25, and tool_result_retrieve for exact line/byte slices) to inspect the raw bytes on demand."
  - question: "How do you inject per-turn vector memory recall without invalidating the system prompt cache?"
    answer: "Never splice recalled memories or current timestamps into the system prompt block. Keep the system prompt immutable and inject per-turn recalled memories as an ephemeral <memory-context> message attached to the tail of the current turn only — marked non-persisted so it does not pollute prior-turn prefix checkpoints."
  - question: "How do CLI and enterprise agent platforms differ on artifact storage retention, access controls, and retrieval APIs?"
    answer: "Production agent runtimes separate inline transcript state from offloaded artifacts: in-session CCR handles live in a thread-safe expirable LRU (hashicorp/golang-lru/v2/expirable) backed by content-addressed disk/blob storage with workspace path containment, PII scrubbing (aragossa/pii-shield), and structured retrieval APIs (JSON path, regex, UAX#29 BM25, and line-range slices) rather than dumping raw files into the prompt."
---

> **[updated 2026-Dec-03 — linked follow-up architecture on extending byte-stable KV-cache prefixes to `ContextFork` subagents and routing between CCR scratch offload vs. subagent spawns (`#94` & `#95`).]**

The most expensive optimization in our Go agent runtime was a feature designed to save tokens.

On paper, the idea looked obvious: if an agent has 42 Model Context Protocol (`MCP`) and built-in tools registered, why send all 42 JSON Schema declarations on every turn? Why not dynamically prune `Request.Tools` mid-run to the 12 tools most relevant to the current step, splice newly recalled vector memories into the system prompt, and slice any tool output larger than `8,000` characters down to a head snippet with `"[omitted content not recoverable]"`?

When we measured that pipeline against a cache-aware baseline — drawing on architectural benchmarks from [`openhuman`](https://github.com/tinyhumansai/openhuman) and our production harness built on [`trpc-agent-go`](https://github.com/trpc-group/trpc-agent-go) — the "token-saving" behaviors were doing the exact opposite:

1. **Dynamic tool shrinking busted the LLM Key-Value (`KV`) cache at byte 0 on every turn**, turning a 90%-discounted cache read into a 100%-billed cold prefill across the entire conversation history.
2. **Destructive truncation blinded the agent to tail error rows**, forcing 3 to 5 retry calls with guessed filter parameters that burned `2.6×` more tokens and `2.3×` more wall-clock time.

Here is the physics of why left-to-right KV caching changes the rules of context compaction, and how we re-architected our Go runtime around **byte-stable prefixes**, **ephemeral tail recall**, and **Content-Addressed Compaction & Retrieval (`CCR`)**.

**Key takeaways**

- **KV caches match strictly left-to-right.** Mutating `Request.Tools` or the system prompt on Turn `N` invalidates every cached turn from Turn `1 … N−1`. Keep `Request.Tools` deterministically sorted and byte-identical on cache-capable providers (`Anthropic`, `OpenAI`, `Gemini`, `Bedrock`); reserve mid-turn tool shrinking for non-caching local models.
- **Instrument prefix divergence, not just token count.** Hash `(sorted_tools, system_prompt, prior_turn_prefix)` across turns so a silent cache bust pages your telemetry before it inflates your invoice.
- **Never tell a reasoning model `"omitted content not recoverable"`.** Replace destructive truncation with a content-addressed `⟦ccr:<sha256>⟧` handle, deterministic zero-LLM shapers (`JSON`, `Diff`, `Search`, `Code`, `Log`), and on-demand `tidwall/gjson` + BM25 query tools.
- **Keep per-turn memory recall out of the system prompt.** Inject `<memory-context>` ephemerally at the active turn tail and strip it before persisting the turn transcript.
{: .key-takeaways}

---

![Comparison of naive dynamic tool shrinking and destructive truncation versus byte-stable KV-cache prefixes and content-addressed CCR handles](/assets/images/diagrams/go-agents/kv-cache-prefix-ccr-architecture.svg)

---

## Interactive Simulator: Watch a Byte-0 Mutation Bust a 4-Turn Trace

Use the interactive simulator below to compare **Naive Dynamic Tool Shrink + Truncation** against **KV-Stable Prefix + CCR Handle Compaction** across a 4-turn SRE debugging trace. Step through Turns 1–4 to inspect the prefix state, cached vs. uncached token split, and Time-To-First-Byte (`TTFB`).

<div id="kv-cache-ccr-sim"></div>
<script defer src="/assets/js/kv-cache-ccr-simulator.js"></script>

---

## Trap 1: Why "Saving 2,000 Tool Tokens" Costs You 40,000 Cached Tokens

In an LLM inference engine, the prompt is serialized into a single flat token sequence in a fixed order:

$$\text{Prefix} = \underbrace{\text{Tools JSON}}_{\text{Block 1}} \;\Vert\; \underbrace{\text{System Prompt}}_{\text{Block 2}} \;\Vert\; \underbrace{\text{Turn } 1 \dots \text{Turn } (N-1)}_{\text{Block 3}} \;\Vert\; \underbrace{\text{Turn } N \text{ Delta}}_{\text{Tail}}$$

Whether you use Anthropic's explicit `cache_control: {"type": "ephemeral"}` breakpoints or OpenAI's automatic prefix routing with `prompt_cache_key`, the attention KV cache can only reuse a block if **every single token before it is byte-for-byte identical**.

Our runtime originally had three seemingly innocent habits that violated left-to-right prefix stability:

1. **Non-deterministic Go map iteration when building `Request.Tools`.** Registering tools from a `map[string]tool.Tool` without sorting by canonical tool name meant Turn 2 occasionally serialized the same 42 tools in a different order than Turn 1.
2. **Mid-turn companion tool toggling.** When the orchestrator enabled subagent spawning (`create_agent`), a callback dynamically injected `wait_for_agents` and `message_agent` into `Request.Tools` on Turn 2 and removed them on Turn 4.
3. **Mid-turn semantic tool pruning on caching providers.** Trimming `Request.Tools` from 42 tools (~4,500 tokens) to 14 tools (~1,500 tokens) on Turn 3 saved 3,000 tokens at the head of the prompt — and immediately invalidated 38,000 tokens of prior tool outputs and reasoning history sitting behind it.

Look at the math on Turn 4 of a typical investigation (`40,000` tokens of prior history, `4,500` tokens of tool schemas):

| Strategy | Tool Tokens | Prior History Tokens | Billed Equivalent (at 0.1× cache read) | Prefill Compute |
|---|---|---|---|---|
| **Dynamic tool shrink (cache bust)** | `1,500` (uncached, `1.0×`) | `40,000` (bust → `1.0×` uncached) | **`41,500` full-price tokens** | 100% re-computed |
| **Byte-stable tool set (cache hit)** | `4,500` (cached → `0.1×` = `450`) | `40,000` (cached → `0.1×` = `4,000`) | **`4,450` full-price token equiv.** | **~90% skipped** |

Shrinking the tool list mid-run cost **`9.3×` more effective input tokens** on Turn 4 than keeping all 42 tools frozen in canonical order.

### The Fix: Capability-Gated Tool Stability and Prefix-Divergence Telemetry

Building on our earlier [prompt caching foundations](/blog/prompt-caching-ai-agents/), we split tool-surface management into two explicit layers between `trpc-agent-go` (the upstreamable framework layer) and our enterprise runtime:

1. **Canonical sorting at serialization (`internal/toolorder`).** Every `Request.Tools` slice is sorted lexicographically by tool name—and every tool's JSON Schema `properties` map is marshaled deterministically—before any provider adapter touches it.
2. **Three-point cache breakpoints + `PromptCacheKey`.** In `trpc-agent-go/model`, we added `PromptCacheKey` to `model.GenerationConfig` (wired to `prompt_cache_key` in `model/openai`) and configured `model/anthropic` to place `cache_control` breakpoints at three exact boundaries when caching is active:
   - the final tool definition in `Request.Tools`,
   - the final static system block, and
   - the latest committed turn boundary.
3. **Freeze `Request.Tools` on cache-capable models; shrink only on local non-caching models.** Companion tools (`read_agent`, `write_agent`, `list_agents`, `tool_result_query`, `tool_result_retrieve`) are registered upfront when the session starts rather than toggled in and out mid-turn.
4. **Prefix-stability hash telemetry.** Before each model call, hash the three prefix segments and emit an OpenTelemetry counter whenever a turn diverges unexpectedly:

```go
type PrefixFingerprint struct {
	ToolsHash        string // SHA-256 of canonical sorted Request.Tools JSON
	SystemPromptHash string // SHA-256 of static system prompt blocks
	PriorHistoryHash string // SHA-256 of committed turns [0 .. N-1]
}

func (t *PrefixTracker) ObserveTurn(ctx context.Context, req PrefixObserveRequest) PrefixDiff {
	prev, ok := t.lastBySession[req.SessionID]
	t.lastBySession[req.SessionID] = req.Current
	if !ok {
		return PrefixDiff{FirstTurn: true}
	}
	diff := PrefixDiff{
		ToolsMutated:        prev.ToolsHash != req.Current.ToolsHash,
		SystemPromptMutated: prev.SystemPromptHash != req.Current.SystemPromptHash,
		HistoryRewritten:    !strings.HasPrefix(req.Current.PriorHistoryHash, prev.PriorHistoryHash),
	}
	if diff.ToolsMutated || diff.SystemPromptMutated || diff.HistoryRewritten {
		t.metrics.PrefixDivergenceTotal.Add(ctx, 1,diff.Attributes()...)
	}
	return diff
}
```

If a future middleware accidentally mutates a tool description or system block mid-session, `PrefixDivergenceTotal` pinpoints which segment broke the cache before the benchmark even finishes.

---

## Trap 2: Per-Turn Memory Recall Belongs at the Tail, Never in the System Prompt

The second silent cache killer is **helpful context injection**.

Many agent frameworks run a semantic vector search against long-term memory before each user turn and template the recalled facts (along with `Current time: 2026-11-20T09:14:22Z`) directly into the system prompt. Because the system prompt sits immediately after `Request.Tools`, changing a single timestamp second or swapping one recalled memory chunk invalidates every turn in the session transcript.

We fixed this with two rules in `trpc-agent-go/memory` and the orchestrator:

1. **Deadline-bounded warm recall + ephemeral `<memory-context>` messages.** Pre-turn memory recall runs under a strict latency budget backed by a short-TTL warm cache (`pkg/ttlcache`) so a slow vector backend never delays TTFB. The recalled citations are formatted into a token-budgeted `<memory-context>` block and attached as an `EphemeralContextMessage` at the **tail** of the current turn request.
2. **Never persist ephemeral recall or raw tool arguments into long-term history.** When the turn completes, `session.Service` strips `EphemeralContextMessage` blocks before committing the turn to the transcript so Turn `N`'s recall block never shifts the prefix for Turn `N+1`. Simultaneously, background episodic memory logging scrubs PII via `aragossa/pii-shield` and records only `(tool_name, call_id, status, one_line_outcome)` rather than re-indexing multi-kilobyte raw tool arguments.

---

## Trap 3: Replacing `"omitted content not recoverable"` with Content-Addressed Compaction (`CCR`)

Once your prefix is byte-stable, the remaining context villain is **oversized tool outputs**: a `kubectl get pods -o json` dump returning `180 KB`, a unified `git diff` spanning 14 files and a `go.sum` lockfile, or a subagent investigation returning `24,000` characters of log evidence.

Earlier in this series, we wrote about [cursor-paging spilled tool output](/blog/cursor-paging-spilled-agent-tool-output/) and why [no data is often truncated data](/blog/no-data-is-often-truncated-data/). While comparing our runtime against OpenHuman's Context Compaction & Retrieval (`CCR`) pattern, we noticed a sharp behavioral failure in our existing context-mode middleware: whenever an output exceeded the inline budget and was trimmed with `"omitted content not recoverable in this release"`, **reasoning models refused to trust the partial view and entered a retry loop**, calling the same tool 3–5 times with slightly different flags trying to recover the missing lines.

And just as important: if you compress old turns by rewriting Turn 2's message content on Turn 6 (sliding-window transcript summarization), **you mutate Block 3 of the prompt prefix and bust the KV cache for Turns 3, 4, and 5**.

### The Principle: Shape Once at Birth, Store by SHA-256, Query Without an LLM

To keep the KV cache intact *and* guarantee zero data loss, compaction must happen **deterministically at the moment the tool result is born**—before it ever enters the committed conversation prefix—and the raw payload must remain addressable by a content hash for the rest of the session.

```mermaid
flowchart LR
    A["Tool executes<br/>(e.g. 180 KB JSON / Diff / Log)"] --> B{"Exceeds inline<br/>budget (8 KB)?"}
    B -- "No" --> C["Pass through verbatim<br/>into committed turn"]
    B -- "Yes" --> D["Store full bytes in CCRStore<br/>(LRU + disk artifact spill)<br/>Key: ⟦ccr:sha256⟧"]
    D --> E["Route to Deterministic Shaper<br/>(JSON / Diff / Search / Code / Log)<br/>Grapheme-safe via rivo/uniseg"]
    E --> F["Commit 3 KB shaped view<br/>+ ⟦ccr:sha256⟧ handle once<br/>(Prefix stays immutable forever!)"]
    F -.->|"Agent needs exact row"| G["tool_result_query<br/>(tidwall/gjson · regex · UAX#29 BM25)"]
    F -.->|"Agent needs raw slice"| H["tool_result_retrieve<br/>(line / byte range)"]
    style D fill:#e8f3ee,stroke:#1f6f50,stroke-width:2px
    style F fill:#e8f3ee,stroke:#1f6f50,stroke-width:2px
    style G fill:#fff8e7,stroke:#b57c1e,stroke-width:1.8px
    style H fill:#fff8e7,stroke:#b57c1e,stroke-width:1.8px
```

Instead of hand-rolling parsers or firing an expensive secondary LLM call to summarize tool output, we built `plugin/tooloutput` in `trpc-agent-go` using battle-tested open-source Go libraries:

| CCR Component | Go Library Used | What It Does Without an LLM |
|---|---|---|
| **Bounded In-Memory + Disk Store** | `github.com/hashicorp/golang-lru/v2/expirable` + `trpc-agent-go/artifact` | Thread-safe LRU bounded by entry count and byte ceiling with TTL eviction; spills oversized payloads to content-addressed disk files (`model.ContentRef` with `SHA256`). |
| **JSON Array & Object Shaper + Query** | `github.com/tidwall/gjson` & `sjson` | Compacts large JSON arrays into a schema header + head rows + tail rows + **error/status-code rows** + **numeric P99 outliers**; powers zero-allocation path queries in `tool_result_query`. |
| **Unified Diff Shaper** | `github.com/sergi/go-diff` / `sourcegraph/go-diff` | Preserves modified code hunks while collapsing generated lockfiles (`go.sum`, `package-lock.json`, `pnpm-lock.yaml`) to single-line `+A/-B` tallies. |
| **BM25 Block Ranking & Grapheme Safety** | `github.com/clipperhouse/uax29/v2` & `github.com/rivo/uniseg` | UAX#29 Unicode word segmentation for BM25 ranking in `tool_result_query` and grapheme-cluster-safe slicing so compaction never splits multi-byte UTF-8, CJK, or emoji sequences. |
| **HTML Stripping & Link Extraction** | `golang.org/x/net/html` | Strips script/style noise from fetched web/doc pages while preserving headings, tables, and anchor targets. |
| **Sub-Agent Summarizer Circuit Breaker** | `github.com/sony/gobreaker/v2` | Offloads sub-agent outputs `> 8,000` chars directly to `<digBaseDir>/outputs/<agent>-result.md` with an `[artifact]` pointer; if an optional LLM fallback summarizer fails 3 consecutive times, trips open to deterministic extractive shaping. |

### How the Five Deterministic Shapers Preserve Signal

A naive `output[:4000] + "\n...\n" + output[len(output)-4000:]` slice destroys the structure of JSON and diffs and drops faults that occur in the middle of a log stream. Our content router classifies the payload and applies a structure-aware shaper:

1. **`JSON` Tabular & Outlier Shaper:** When a tool returns a JSON array of 1,500 pod or metric objects, the shaper infers the field schema, keeps the first 3 and last 2 items, scans every element via `tidwall/gjson` to retain any element containing error signals (`status >= 400`, `error != ""`, `state == "CrashLoopBackOff"`, `ready == false`) plus the min/max outlier rows for numeric fields (`latency_ms`, `restart_count`, `memory_bytes`), and emits the `⟦ccr:<sha256>⟧` handle with the discovered JSON keys so the agent knows exact `gjson` paths it can query.
2. **`Diff` Shaper:** Parses unified diffs into file deltas, collapses lockfiles and vendor directories to `go.sum (+142/-98 lines collapsed — use tool_result_retrieve to inspect)`, and keeps changed function headers and hunks intact.
3. **`Search` Shaper:** Groups `path:line:match` ripgrep hits by file, ranks files by query-term density, displays the top matches per file, and tallies `[+18 more matches in internal/orchestrator/ — query ⟦ccr:…⟧ with pattern]`.
4. **`Code` Shaper:** Keeps `package`, `import`, type definitions, function/method signatures, and any lines containing `TODO`, `FIXME`, `error`, or `panic`, while folding deep function bodies to `{ /* … 48 lines (lines 112–160) in ⟦ccr:…⟧ … */ }`.
5. **`Log/CLI` Overlay + `result_focus` Steering:** Heavy read/fetch tools accept an optional middleware-stripped `result_focus` string argument. When the model passes `result_focus: "connection refused or TLS handshake timeout"`, the shaper runs an inline BM25 / substring pass while compacting the payload so the exact lines the model asked for are guaranteed to appear in the inline preview.

### Zero-LLM Retrieval: `tool_result_query` and `tool_result_retrieve`

Because the compacted preview ends with an explicit contract:

```text
⟦ccr:9f4a2c8e1b7d4039⟧ (184,320 bytes stored, 1,500 JSON items; keys: [items.#.name, items.#.status, items.#.latency_ms, items.#.error])
→ Use tool_result_query(handle="⟦ccr:9f4a2c8e1b7d4039⟧", gjson_path="items.#(status>=500)#") or tool_result_retrieve(handle="⟦ccr:9f4a2c8e1b7d4039⟧", start_line=1, end_line=120).
```

the agent never re-runs the expensive upstream MCP or Kubernetes tool. If the inline outlier table already contains the failing pod, it proceeds immediately; if it needs another slice, it queries the in-memory `CCRStore` in `< 5 ms` with zero network I/O and zero secondary LLM calls.

---

## Bonus: Two-Stage Tool Search with Score-Gap Abstention

What if your enterprise platform genuinely connects to 600+ MCP tools across GitHub, Jira, Datadog, Grafana, Prometheus, AWS, and Kubernetes—far too many to put in `Request.Tools` even once?

You keep the **core tool surface fixed and cache-stable** (including a `search_tools` meta-tool) and run **Two-Stage Tool Discovery (`RetrieveThenDecide`)** inside `search_tools`:

1. **Content-Hash Embedding Cache:** We hash each tool declaration by `SHA256(name + "\x00" + description + "\x00" + schema_hash)` so startup and MCP sidecar refreshes skip re-embedding unchanged tools.
2. **Stage 1 (Namespace/Family Narrowing) → Stage 2 (Hybrid BM25 + Vector + Co-Occurrence):** Narrowing by integration family first prevents large, noisy MCP catalogs from drowning out specialized tools.
3. **Score-Gap & Minimum-Confidence Abstention:** Most importantly, a naive top-`K` vector search always returns `K` tools even when the user asks a conversational or pure-reasoning question that needs **zero** external tools. Adding a minimum cosine/BM25 confidence floor and a top-1-to-top-`K` score-gap gate lets the index **abstain (`0` tools returned)** on no-tool intents—verified by an automated benchmark suite (`tool_search_bench_test.go` over a labeled `intents.jsonl` corpus measuring `top-1`, `top-3`, `recall@20`, and false-positive rate on tool-less queries).

---

## When Not to Use This Pattern (Honest Reversal Conditions)

- **Single-turn stateless classifiers or extraction pipelines:** If your workload is a one-shot prompt that calls zero tools and exits after Turn 1, KV-cache across turns and CCR handles add no value.
- **Tiny local models (`< 8B` parameters) on non-caching runtimes:** If you are running a 4K–8K context model locally without prefix caching, send only the 3–5 tools needed for that turn; raw context window exhaustion will kill you before KV-cache misses do.
- **Payloads under `4–8 KB`:** Never wrap a 900-byte output in a `⟦ccr:sha256⟧` handle. If the full output fits comfortably inline, indirection only costs an extra turn.

For every multi-turn production agent running on frontier models, however, the rule holds: **freeze the prefix, push dynamic context to the ephemeral tail, and compact tool outputs at birth into content-addressed handles.**

*([updated 2026-Dec-03 — added `ContextFork` & subagent routing follow-up] To see how byte-identical KV-cache prefixes extend to **`ContextFork` subagents**—so forked helper agents reuse ~90% of the parent's warm prompt cache without mutating `SystemMessage`—and when `⟦ccr:sha256⟧` scratch offload beats spawning a subagent altogether, read [`#94`](/blog/why-coding-agents-stopped-multi-agent-by-default/) and [`#95`](/blog/plan-mode-guard-context-fork-subagents-go/).)*
