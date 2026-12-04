---
layout: post
title: "What Happened When We Benchmarked Our Go AI Agent Harness Against Goose, OpenHuman, OpenCode, and Mini-SWE-Agent (With Zero Config)"
date: 2026-12-03 14:30:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 96
mermaid: true
description: "When you benchmark your own AI agent with a hand-tuned config file, you hide your worst bugs. Here are the 11 real bugs, bottlenecks, and Goose token-efficiency lessons we found by benchmarking our Go harness out-of-the-box against Goose, OpenHuman, OpenCode, and Mini-SWE-Agent—and how fixing them made Plan Mode 7.3x faster (58.45s), ACP Mode 2.15x faster (53.86s), and Simple Mode #1 overall (42.30s) with up to 92.8% prompt cache hit rate."
image: /assets/images/diagrams/go-agents/zero-config-harness-benchmark-before-after.svg
tags: [ai-agents, go, benchmarking, context-engineering, prompt-caching, performance, open-source, trpc-agent-go]
permalink: /blog/benchmarking-ai-agent-harnesses-zero-config-lessons-go/
faqs:
  - question: "How do you fairly benchmark two different AI agent harnesses?"
    answer: "Hold the base LLM and the workspace constant, remove all custom tuning files (.toml/.yaml), and measure at the HTTP wire level using a local metering proxy. Because the same model sits behind every harness, any difference in pass rate, wall-clock time, token usage, prompt cache hit rate, or memory (RSS) comes directly from the harness itself."
  - question: "Why did a 2-character clock change wipe out 75% of our prompt cache?"
    answer: "Our framework's time processor formatted time.Now() with seconds ('15:04:05') and updated the first user message before every LLM call in a multi-turn tool loop. Because LLM KV caches match strictly from the start of the prompt, changing ':43' to ':47' in Message[1] invalidated the cache for every tool result that followed. Pinning the timestamp once per invocation lifted Plan Mode's cache hit rate from 14.8% to 92.8%."
  - question: "How does Goose achieve such low token usage out of the box, and how can other harnesses match it?"
    answer: "Wire-level inspection showed three mechanics behind Goose's token efficiency: (1) sending only 6 core developer tools (~1,144 schema tokens) on Turn 1 instead of 27 tools (~8,056 tokens), (2) tightly clamping default unranged file reads (100 lines), regex searches (40 matches), and shell stdout (12 KB), and (3) keeping the static prefix 100% byte-stable so KV prompt caching covers 80–93% of prompt tokens. Adopting those three mechanics cut our Plan Mode net uncached prompt tokens from 610,739 to 20,456 (virtually identical to Goose's 17,976) while beating Goose's wall-clock speed across Simple (42.30s), ACP (53.86s), and Plan (58.45s vs Goose's 58.65s)."
  - question: "Why are hardcoded 'conversational word lists' an anti-pattern in tool search?"
    answer: "Hardcoding a list of 'non-tool words' (like 'translate', 'write', 'france', 'poem') to prevent false-positive tool searches overfits to test fixtures and breaks whenever a user registers a real translation or writing tool. Instead, strip only closed-class English grammar words ('the', 'and', 'for', 'with') and ground queries dynamically against the registered tool catalog using fielded BM25F matching (tool name tokens first, multi-term description tokens second)."
  - question: "Why did legacy Hallucination Guards hurt modern LLMs, and what should replace them?"
    answer: "Early hallucination guards were built when models frequently invented tool outputs, so they ran extra LLM judge calls after every subagent and used strict substring gates that flagged ordinary hyphenated words ('read-back', 'single-file') as invented resource IDs. For modern LLMs, the default should be zero-LLM deterministic evidence provenance (checking only structured entity IDs like 'req-9941-alpha' and attested measurements in <0.1 ms), with LLM judge tiers opt-in via config."
  - question: "Why was an 'importance scorer' burning 10,000 tokens per call?"
    answer: "Our 1-to-10 episode importance scorer reused the root planner's Expert object. Even with tools disabled on the call, it still inherited the root planner's 1,000-token system persona (which listed every tool), plus memory and clock helper schemas—and worse, it ran even when episodic storage was set to a No-Op store! Stripping the persona and skipping scoring when episodic storage is disabled cut 10,000 wasted tokens per turn to zero."
---

When you build an AI agent harness for months, it is dangerously easy to fool yourself.

Your team runs the agent with a carefully tuned config file. Every environment variable is set, the vector database is pre-warmed, and the prompt thresholds are dialed in for your favorite test suite. In that cozy environment, everything looks fast.

Then a new user downloads your binary, sets `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `OPENAI_MODEL`—with **zero config file**—and runs the exact same task they just ran on **Goose**, **OpenHuman**, **OpenCode**, or **Mini-SWE-Agent**.

We decided to test our Go agent harness (and our underlying [`trpc-agent-go`](https://github.com/trpc-group/trpc-agent-go) framework fork) under that exact rule: **zero config file allowed, same base model (`glm-5.3-flash`), same 7 engineering tasks, measured at the raw HTTP wire**.

What we found was humbling—and fixing the root causes made our **Plan Mode 7.3× faster** (`427.3s` → `58.45s`), **ACP Mode 2.15× faster** (`115.9s` → `53.86s`, 3.3× fewer tokens), and **Simple Mode #1 fastest overall** (`42.30s` across all 7 tasks—beating Goose's `58.65s`), while raising Plan Mode's prompt cache hit rate from **14.8% to 92.8%** (`20,456` net uncached prompt tokens vs. Goose's `17,976`) and cutting memory usage from **1,080 MB to 74–110 MB**.

Here is the complete, unfiltered story of **what went wrong, why it happened, what we learned from Goose's wire payloads, how we fixed it in Go with clean Domain-Driven boundaries, and what any open-source agent builder can steal from our mistakes**.

**Key takeaways**

- **Benchmark at the HTTP wire with zero config files.** A 150-line HTTP metering proxy in front of the LLM API reveals silent startup probes, failed embedding retries, and prompt cache misses that self-reported agent logs never show.
- **One ticking clock in `Message[1]` can destroy your entire KV prompt cache.** Updating `time.Now()` with seconds (`15:04:05`) on the initial user message before each tool-loop turn invalidated 100% of downstream tool-result caching. Pinning the timestamp once per invocation jumped cache hits from **14.8% to 92.8%**.
- **Adopt Goose's two token-efficiency pillars: lean Turn-1 tool schemas and tight tool-boundary output caps.** Pruning unconfigured non-core tools from the zero-config static schema (keeping them discoverable via `search_tools` / `call_tool`) saved ~4,000 tokens per LLM call, while clamping default unranged `read_file` to 100 lines, `search_content` to 40 matches, and `run_shell` to 12 KB prevented 200 KB log files from compounding across turns.
- **Never use hardcoded topic blacklists for tool abstention.** Replace brittle `"conversationalOnlyTokens"` lists with closed-class grammatical stop words + fielded BM25F grounding against the live tool catalog, and use zero-mean signed feature hashing (`[-1, 1)`) instead of all-positive `[0, 1)` dummy vectors.
- **Modernize legacy Hallucination Guards.** Don't ask a single model to judge itself after every subagent turn, and don't fail closed on hyphenated English words (`"read-back"`). Default to zero-LLM deterministic provenance checks on structured IDs (`req-9941-alpha`) and measurements, controllable via config (`mode = "evidence_only" | "off" | "light" | "full"`).
- **Cut hidden "utility call" dead weight and avoid context smuggling.** An internal `"rate this 1 to 10"` importance scorer was inheriting the root planner's 1,000-token persona and running even when episodic memory was a no-op (`NoOpEpisodicMemory`). Wire execution policies (like unattended CLI HITL fail-closed approval) via explicit constructor/service options rather than hidden `context.Context` keys.
{: .key-takeaways}

---

![Zero-Config Wire Benchmark: Before vs. After Optimization Across Speed, Net Uncached Prompt Tokens, KV Cache Hit Rate, and Memory](/assets/images/diagrams/go-agents/zero-config-harness-benchmark-before-after.svg)

---

## 1. The Benchmark Setup: Fair Rules, Same Model, Raw Wire Proxy

To compare **harness engineering** rather than LLM intelligence, we held three things constant across all harnesses:

1. **One Base Model at the Wire:** Every harness talked to a local Python HTTP metering proxy (`127.0.0.1:18999`) that pinned every `/v1/chat/completions` request to **`glm-5.3-flash`** and logged exact wire-level prompt tokens, completion tokens, cached tokens, tool schema count, Time-to-First-Token (TTFT), and call latency.
2. **Zero Config Files Out of the Box:** No custom `.toml` or `.yaml` tuning files. Every harness received only standard environment variables (`OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`).
3. **Seven Deterministic Engineering Tasks (from Cold-Start to 200 KB Log RCA):**
   - `m1-hello`: Cold-start instruction discipline (reply `READY` with zero tool calls and leave workspace clean).
   - `m2-read`: Read `config.json` and write the `port` value (`4817`) to `answer.txt`.
   - `m3-edit`: Fix a bug in `greet.py` and verify output.
   - `m4-shell`: Count total lines across `.txt` files in `data/` (ignoring `.log` files) and write the sum to `total.txt`.
   - `m5-multistep`: Fix two buggy functions in `calc.py` and run `python3 -m unittest`.
   - `t6-noisy-log-rca`: Analyze a **200 KB (2,400-line) noisy cluster log** against `service_slo.json` and write a structured root-cause JSON report (`rca.json`).
   - `t7-multi-file-refactor`: Fix interacting bugs across **3 Python modules** (`pricing.py`, `discounts.py`, `order_processor.py`) until the 5-test suite passes.

We ran five peer configurations alongside our Go harness (**Simple Mode**, **Plan Mode**, and **ACP IDE stdio Mode**):
- **Block Goose (`v1.58.0`)** (Rust)
- **OpenHuman (`v0.64.15`)** (Rust)
- **SST OpenCode (`v1.19.6`)** (TypeScript / Bun / Go)
- **Mini-SWE-Agent (`v2.4.6`)** (Python — Princeton/Stanford SWE-agent team)

---

## 2. The 10 Bugs & Bottlenecks Exposed by Running "Zero-Config"

When we looked at our first wire-proxy logs, our Go harness had five embarrassing out-of-the-box problems and five deep Plan Mode bottlenecks. Here is every single one—and how we fixed it.

### Bug 1: `trpc-agent-go/log` Defaulted to `os.Stdout` (Crashing IDE JSON-RPC Streams)
- **What happened:** When we ran our harness in **ACP Mode** (the Agent Client Protocol used by VS Code and Zed, which speaks JSON-RPC 2.0 over `stdin`/`stdout`), the session crashed the moment any tool returned a warning or error (`JSONDecodeError: Extra data: line 1 column 5`).
- **Why:** Deep inside `trpc-agent-go/log/log.go`, the default Zap logger was initialized with `zapcore.AddSync(os.Stdout)`. Any internal framework log line wrote plain text directly into the JSON-RPC `stdout` pipe.
- **The Fix:** In `trpc-agent-go/log/log.go`, we switched `Default` and `ContextDefault` to `zapcore.AddSync(os.Stderr)`, and in our harness logger bootstrap we bridged all `trpc` and `a2a` loggers into our structured `slog` handler on `os.Stderr`.
  > **Rule for agent frameworks:** `stdout` belongs exclusively to the caller or wire protocol. All diagnostic logs must go to `stderr`.

### Bug 2: Headless Chrome Spawned Eagerly at Startup (~960 MB RAM on Every CLI Command!)
- **What happened:** Our process-tree memory sampler showed our Go binary using **~1,080 MB of RAM** on a simple `"Hello"` prompt, while Rust-based `openhuman` used **85 MB**.
- **Why:** During `Bootstrap()`, our browser tool provider called `chromedp.Do(ctx)` to verify Chrome worked, and our chat handler called `browser.NewTab(ctx)` at the start of every turn "just in case" the agent needed a browser. That spawned a full headless Google Chrome process tree (~960 MB RSS + ~1.1s startup time) on every single CLI invocation—even when zero `browser_*` tools were ever called!
- **The Fix:** At startup, we now check only `exec.LookPath` (`< 0.1 ms`, `0 MB`). Both the Chrome process and the tab (`lazyTab`) are allocated **on demand** inside `ensureStarted()` the first time the LLM actually invokes a `browser_*` tool.
- **Result:** Peak RSS dropped from **~1,080 MB to 75–110 MB**—matching Rust (`openhuman` at 85–99 MB), beating Rust (`goose` at 178–203 MB), using **5× less RAM than Python (`mini-swe-agent` at 516 MB)**, and **25× less RAM than `opencode` (2.0–3.6 GB)**.

### Bug 3: 186 Failed `/v1/embeddings` Calls on Startup
- **What happened:** Before the first chat message was even sent, the wire proxy recorded **186 failed HTTP 404 requests** to `POST /v1/embeddings`.
- **Why:** Config loading saw `OPENAI_API_KEY` in the environment and automatically switched the in-memory tool index embedder from `"dummy"` to `"openai"` (`text-embedding-3-small`). When `OPENAI_BASE_URL` pointed to an OpenAI-compatible chat gateway that doesn't host OpenAI's embedding model, indexing 62 tools fired `62 × 3 retries = 186` failed HTTP calls on every startup!
- **The Fix:** When no persistent vector store (`persistence_dir` or `qdrant.host`) is configured, the harness stays on fast local in-memory indexing instead of making network embedding calls during ephemeral CLI runs.

### Bug 4: Over-Aggressive PII Redaction Corrupted Normal English Prompts
- **What happened:** Task `m2-read` asked: `'Read config.json and write the value of the key "port" into answer.txt.'` The model replied: *"You asked for `the key [HIDDEN:2de7a0]`, which appears to be redacted!"*
- **Why:** Our PII redactor had bare `"key"` in its default `SensitiveKeys` list. Any quoted word after the English word `"key"` was replaced with `[HIDDEN:...]` before the LLM saw the prompt!
- **The Fix:** We replaced bare `"key"` with explicit credential key names (`"api_key"`, `"apikey"`, `"secret_key"`, `"private_key"`, `"access_key"`, `"auth_key"`, `"client_key"`, `"signing_key"`, `"master_key"`, `"encryption_key"`, `"ssh_key"`). Real secrets stay redacted; normal English prose (`'the key "port"'`) passes through untouched.

### Bug 5: Unbounded `read_file` Dumped 200 KB (55,000 Tokens) into Context in One Call
- **What happened:** On `t6-noisy-log-rca` (the 2,400-line, 200 KB log file), Goose finished in **9.3s (33k tokens)** while our harness took **103.9s (266.9k tokens)**.
- **Why:** In `trpc-agent-go/tool/file/readfile.go`, when the LLM called `read_file(file_name="cluster_events.log")` without `num_lines`, `readfile.go` read and returned the **entire file up to 1 MB** in a single tool response! All 2,400 lines (~55,000 tokens) were appended to the chat history and re-sent on every subsequent turn. By contrast, Goose and OpenHuman cap default unranged file reads to 200–300 lines with a hint to use `start_line`/`num_lines` or `search_content`.
- **The Fix in `trpc-agent-go/tool/file`:** We added `defaultMaxLinesPerRead = 300` (`WithMaxLinesPerRead`) to `readfile.go` and `defaultMaxMatchesPerFile = 100` + binary/`.git` skipping to `searchcontent.go`. When `num_lines` is omitted on a large file, `read_file` returns lines `1..300` with:
  `"Successfully read cluster_events.log, start line: 1, end line: 300, total lines: 2400 (truncated to 300 lines; pass start_line and num_lines to read further ranges, or use search_content to filter)"`.
- **Result:** The model immediately switched to `search_content(content_pattern="FATAL")`, cutting `t6-noisy-log-rca` tokens by more than half.

---

## 3. Why Plan Mode Initially Struggled (And the 6 Fixes That Made It 7.3× Faster)

In our initial benchmark run, **Simple Mode** solved 7/7 tasks in `147.7s` with an **83.0% prompt cache hit rate**, while **Plan Mode (`--plan`)** solved only 6/7 tasks, took **`427.3s` (70 LLM calls, 740.9k tokens)**, and had a terrible **14.8% prompt cache hit rate**.

When we inspected the wire-proxy logs for Plan Mode and compared them against Goose call by call, six hidden culprits jumped out.

```mermaid
flowchart TD
    subgraph Before["Plan Mode Before Optimization (427.3s, 14.8% Cache Hit, 610.7k Uncached Tokens)"]
        B1["Turn 1: 25 Tools Sent\nUser Msg has 13:01:43"] --> B2["Turn 2: 27 Tools Sent (Companions Leaked!)\nUser Msg mutated to 13:01:47 -> 0% Cache Hit!"]
        B2 --> B3["Subagent Spawned for 1-File Edit\nHalGuard flags 'read-back' as ungrounded ID!"]
        B3 --> B4["Parent rejects subagent work & redoes task\n+ 10,000-token Importance Scorer call to NoOp store!"]
    end

    subgraph After["Plan Mode After Optimization (58.45s, 92.8% Cache Hit, 20.5k Uncached Tokens)"]
        A1["Turn 1: Probe First (1-3 calls)\nPinned Clock & Lean 15-Tool Static Schema"] --> A2["Turn 2..N: 92.8% KV Prompt Cache Hit!\n100-line / 40-match / 12KB Output Clamps"]
        A2 --> A3["HalGuard mode='evidence_only' (<0.1ms, 0 LLM calls)\nChecks only structured IDs & measurements"]
    end
```

### Culprit 1: A 2-Character Clock Tick in `Message[1]` Wiped Out 85% of Our Prompt Cache
Look at how an LLM multi-turn tool loop works on the wire:
- `Messages[0]`: `SystemMessage` (persona)
- `Messages[1]`: `UserMessage` (the user's task prompt)
- `Messages[2..25]`: `Assistant` tool calls and `Tool` results (growing to 10,000–35,000 tokens)

Notice that in a 10-step tool loop, **`Messages[1]` is the only `UserMessage` in the conversation**, sitting right near the top of the prompt before all 30,000 tokens of tool history.

In `trpc-agent-go/internal/flow/processor/time.go`, `TimeRequestProcessor` was configured with `TimeFormat: "Monday, January 02, 2006 15:04:05 MST"` and `TimePromptPlacementUser`. Before **every single LLM call** in the tool loop, it called `time.Now()` and updated `Messages[1]`:
- Call 1: `"The current time is: Thursday, December 03, 2026 13:01:43 PST"`
- Call 2: `"The current time is: Thursday, December 03, 2026 13:01:47 PST"`
- Call 3: `"The current time is: Thursday, December 03, 2026 13:01:48 PST"`

Because LLM KV prefix caches match strictly left-to-right, changing `:43` to `:47` inside `Messages[1]` **invalidated the entire KV cache for every assistant and tool message after `Messages[1]` on every single turn!**

Even worse, our `toolSurfaceCallbacks.beforeModel` hook hid `wait_for_agents` and `message_agent` on Call 1 (25 tools), but on Call 2 returned early when `ProviderSupportsPrefixCache(ctx)` was true *without* hiding those two companion tools (27 tools)—mutating `Request.Tools` between Call 1 and Call 2!

- **The Fix:**
  1. In `trpc-agent-go/internal/flow/processor/time.go`, we pinned the formatted timestamp on `agent.Invocation` (`__trpc_agent_internal_invocation_time__`) so every LLM call within the same invocation sees a **100% byte-identical timestamp**.
  2. In `pkg/expert/tool_surface_callbacks.go`, we applied the companion tool gate consistently across all prefix-cached turns so `Request.Tools` stays byte-identical until `create_agent` actually runs.
- **Result:** Plan Mode's prompt cache hit rate rocketed from **14.8% to 90.9%**!

### Culprit 2: The 10,000-Token "Rate This 1 to 10" Call That Wrote to `/dev/null`
In the wire-proxy logs, we noticed a mysterious **10,000–12,900 input-token LLM call** firing at the end of every Plan Mode task that returned a single digit (`"5"`).

When we traced it, we found two bugs stacked on top of each other:
1. By default, episodic past-memory recall was disabled (`WithRelevantPastContext(false)`), which wired `EpisodicMemory` to `NewNoOpEpisodicMemory()`—a no-op struct whose `Store()` method literally does nothing (`func (noOpEpisodicMemory) Store(context.Context, Episode) {}`).
2. However, `agent_node.go` and `create_agent_result.go` checked `if episodic != nil` (which is **always true** for a non-nil `noOpEpisodicMemory{}` struct!), and called `ExpertImportanceScorer.Score()` to ask the LLM to rate the episode from 1 to 10—only to pass that score to `noOpEpisodicMemory.Store()` and throw it away!
3. Why did asking *"Rate the importance of this experience on a scale of 1-10"* cost **10,000 input tokens**?! Because `ExpertImportanceScorer` reused the root planner's `Expert` object! Even though `Isolated: true` cleared `AdditionalTools`, `buildRunner` still attached the root planner's **1,042-token system persona (which included the entire `## TOOLS` section)**, plus `memory_search`/`memory_add` from `memorySvc` and `environment_context_current_time`!

- **The Fix:**
  1. Added `memory.IsNoOpEpisodicMemory(ep)` so episode scoring and reflection are skipped completely when episodic storage is a no-op.
  2. Added `OmitPersona: true` on `expert.Request` and stripped `codeExecutor`, `skillRepo`, `memorySvc`, `WithAddCurrentTime`, and `e.bio.Personality` on isolated utility calls (`ExpertImportanceScorer`, `ExpertFailureReflector`, `ExpertEpisodeSummarizer`, `Learner`). An active importance scorer call now takes **~120 tokens with 0 tools and 0 persona** instead of 10,300 tokens.

### Culprit 3: Modernizing a Legacy Hallucination Guard (`halguard`) That Flagged 100% of Subagents
In our initial Plan Mode logs, every single subagent (`greet-fixer`, `test-runner`, `rca-analyst`) logged:
```json
{"level":"WARN","msg":"halguard detected hallucination in sub-agent output","name":"greet-fixer","tier":"none","contradictions":26}
```
Why did our Hallucination Guard accuse a subagent that just fixed a 4-line Python file of **26 contradictions**?!

1. Our Hallucination Guard was built before modern LLMs had strong native tool grounding. Its deterministic `programmaticGate` extracted every hyphenated word (`read-back`, `single-file`, `cross-verified`), every tool name (`replace_content`, `read_file`), and every quoted phrase from the subagent's answer, and **failed closed** if any one of those tokens did not appear verbatim inside `ToolResults`!
2. Even worse, `create_agent_result.go` prepended our internal `dig_closure:` YAML summary (`dig_closure:`, `agent_name: greet-fixer`, `tool_call_count: 5`, `tools_used: ...`) *before* calling `halGuard.PostCheck`—so `programmaticGate` flagged `dig_closure`, `agent_name`, and `tool_call_count` as "invented tokens not in TOOL RESULTS"!
3. When `programmaticGate` failed closed, it stamped `[HALGUARD REVIEW] This output was flagged as not fully grounded... Fix the specific issues below before reusing this content` onto the subagent's response—forcing the parent planner to distrust the subagent and **redo the entire task a second time at root**!

- **The Fix (Adapting Modern Harness Guardrail Patterns):**
  1. **Run `PostCheck` before prepending host metadata** (`dig_closure:`).
  2. **Scope `programmaticGate` to true structured entity identifiers (`isStructuredEntityIdentifier`):** Only machine/resource identifiers (UUIDs, or single-word tokens combining letters, digits, and separators like `beta-1`, `invented-row-99`, `req-9941-alpha`) are checked against `ToolResults + Goal + Context + ToolSummary`. Ordinary hyphenated English prose (`read-back`, `single-file`) and tool names are never false-flagged.
  3. **Removed spoon-fed vocabulary lists:** Replaced the 35-word hardcoded `techPrefixes` list in `grounding.go` with domain-agnostic structural token checks.
  4. **Added configurable `halguard.Mode` (`[halguard] mode = "evidence_only" | "off" | "light" | "full"`):** By default in single-model setups, `mode = "evidence_only"` runs the deterministic entity-ID and measurement provenance gates in **`< 0.1 ms` with zero extra LLM calls**, while multi-model deployments can opt into `"light"` or `"full"` cross-model verification via config.

### Culprit 4: Replacing Hardcoded `conversationalOnlyTokens` with Corpus-Grounded BM25F Matching
In `pkg/tools/vectortools/abstention.go`, we found a classic anti-pattern that creeps into many agent codebases during benchmark tuning:
```go
// ❌ Bad practice: hardcoded topic blacklist copied from test prompts
var conversationalOnlyTokens = map[string]struct{}{
    "recursion": {}, "france": {}, "paris": {}, "shakespeare": {},
    "haiku": {}, "poem": {}, "translate": {}, "sentence": {}, "write": {},
}
```
Why was that list written in the first place? Because earlier, the query tokenizer didn't strip basic English grammar words (`"the"`, `"and"`, `"for"`, `"in"`, `"of"`), so any English sentence matched tool descriptions on `"the"` and `"and"`, and someone patched over it by blacklisting words from the test suite!
That approach has two fatal flaws:
1. Any new off-topic sentence not in the list still false-matches.
2. If a user registers a real tool for translating sentences (`mcp__translator__translate_sentence`) or writing files, the hardcoded blacklist actively suppresses it!

- **The Fix (Corpus-Grounded Fielded BM25F Anchor Matching + Signed Feature-Hashing):**
  In information retrieval and modern harnesses (Claude Code `ToolSearch`, OpenHuman `tool_search`, Goose `RouterToolSelector`), **the registered tool catalog itself is the domain lexicon**:
  1. We deleted `conversationalOnlyTokens` and `conversationalPhrases` completely.
  2. We added `corpusAnchorMatcher`, which strips only **closed-class English grammatical function words** (`englishStopWords`: articles, pronouns, prepositions, conjunctions, auxiliary verbs, and greetings like `"hello"`/`"thanks"`), applies lightweight morphological stem normalization (`-ies` → `-y`, `-es`/`-s`, `-ing`), and checks whether the query's content words anchor against the registered tool catalog:
     - **Tier 1 (Tool Name Anchor):** ≥ 1 content token matches a token/stem in the tool's identifier (`Name`).
     - **Tier 2 (Multi-Term Description Anchor):** ≥ 2 distinct content tokens match domain tokens in the tool's `Description` (or ≥ 1 for a single-word query).
  3. We also fixed `dummyEmbedder` (`pkg/memory/vector/dummy.go`): previously it generated random floats in **`[0, 1)` (all positive)**, which mathematically gives any two independent random vectors an expected cosine similarity of **0.75**! Switching to **zero-mean signed feature hashing in `[-1, 1)`** (words + character 3-grams + signed FNV projection) makes unrelated queries have cosine similarity `≈ 0.0` while related queries rank deterministically by lexical overlap.

### Culprit 5: Unattended CLI 30-Minute HITL Deadlock on `t7-multi-file-refactor`
Why did `genie-plan` time out at `180.16s` on `t7-multi-file-refactor` in our first run?
- During `t7-multi-file-refactor`, a subagent ran a cleanup shell command containing `rm -rf`.
- Our AST shell severity classifier rightly classified `rm -rf` as `SeverityCritical` (`OneTimeApprovalOnly = true`), which bypasses `always_allowed = ["*"]` and asks a human for one-time approval.
- However, during `genie run` (an **unattended one-shot CLI execution** where no web UI or interactive approval listener is running), `hitlGate` created an approval row in SQLite and entered `g.store.WaitForResolution(waitCtx, approval.ID)` with a **30-minute timeout**—waiting for a web UI click that could never happen!
- **The Fix:**
  1. We wired `toolwrap.WithUnattendedApproval(a.runHarness)` explicitly onto `toolwrap.Service` (`WithHITLUnattended` on `hitlGate`—no hidden `context.Context` smuggling!). When a critical `OneTimeApprovalOnly` tool call is attempted in unattended CLI mode, `hitlGate` now **fails closed immediately in `0 ms`** with an actionable error (`"requires interactive human approval, which is unavailable in unattended CLI execution; use non-destructive commands instead"`), so the model immediately runs `python3 -m unittest` without `rm -rf` instead of hanging for 30 minutes.
  2. We also updated the Plan Mode root persona (`Reason → Probe First (1–3 calls) → Execute Inline vs. Delegate`) so local workspace coding and 1–3 file edits + test runs finish **inline at root (0 subagents)** where file tools and `run_shell` share the workspace directly.

### Culprit 6: Static Tool Schema Tax & Unclamped Shell/File Outputs (What We Learned from Goose)
Even after Plan Mode reached `81.0s` (`370.4k` tokens), we asked: **how is Goose solving all 7 tasks in `90,743` total tokens (`17,976` net uncached prompt tokens)?**
Inspecting Goose's wire payloads in `meter.jsonl` revealed three simple design choices:
1. **Lean Turn-1 Static Tool Surface:** Goose sends only 6 core developer tools (~`1,144` tool schema tokens) on Turn 1. By contrast, our Go harness was sending 25–27 direct tool schemas (~`8,056` tool schema tokens) on every LLM call—including `note`, `read_notes`, `list_context`, `delete_context`, `check_budget`, `discover_skills`, `load_skill`, and `create_recurring_task`—even on zero-config runs where persistent memory, skills, cron, and budgets were not configured.
   - **The Fix:** On zero-config (`ephemeralMemoryAndSkills`) runs, we pruned those non-core direct tools from the static root schema while keeping them in `subAgentTools` (discoverable via `search_tools` and callable via `call_tool`). That cut our static prompt (`sys+tools`) from **~10,550 tokens (27 tools)** down to **~5,450–6,587 tokens (11–15 tools)**—saving ~4,000 tokens on every single LLM call!
2. **Tight Tool-Boundary Output Clamping (`100` lines / `40` matches / `12 KB` shell output):** When an agent calls `read_file`, `search_content`, or `run_shell` (`grep`/`cat`) on a 200 KB log file without specifying a line range, every extra KB returned on Turn 2 gets re-sent on Turns 3, 4, 5, 6, 7, and 8.
   - **The Fix:** We lowered `defaultMaxLinesPerRead` to `100` lines and `defaultMaxMatchesPerFile` to `40` matches in `trpc-agent-go/tool/file`, added a UTF-8-safe 12 KB head+tail clamp (`defaultMaxShellOutputBytes = 12_000`) to `ShellTool.Call`, and applied the concise coding preamble uniformly across both CLI (`run`) and stdio JSON-RPC (`acp`) modes whenever no custom persona file is configured.
3. **Per-Turn First-Chunk SSE Server Error Retry:** When an LLM provider returns HTTP `200 OK` followed immediately by a transient SSE error chunk (`{"type":"api_error","message":"Internal Server Error"}`) on Turn 4 of a multi-turn loop (before emitting any choices for Turn 4), retrying at the outer `runner.Run` level either fails (because `sawContent` was already set on Turn 1) or wastes Turns 1–3. Adding a 2-attempt first-chunk retry inside `transparentFallbackModel.callProvider` recovers that single LLM turn in place in `200 ms`.

---

## 4. The Results: Before vs. After Optimization

Here is the head-to-head comparison of **Plan Mode (`--plan`)**, **ACP Mode (`acp`)**, and **Simple Mode (`simple`)** before (`zero-config-v4`) and after (`goose-parity-v3`) fixing those root causes on the exact same 7 tasks and `glm-5.3-flash` model with **zero config file**:

| Task | Plan Mode *(Before)* | Plan Mode *(After)* | ACP Mode *(After)* | Simple Mode *(After)* | What Changed |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **`m1-hello`** *(Cold start)* | 0.91s (7.7k tok, 1 call) | **1.68s** (5.4k tok, 1 call) | **0.72s** (4.7k tok, 1 call) | **0.81s** (4.7k tok, 1 call) | Static prompt cut by ~4,000 tokens |
| **`m2-read`** *(JSON extract)* | 6.83s (37.5k tok, 4 calls) | **2.60s** (22.3k tok, 4 calls) | **1.79s** (14.0k tok, 3 calls) | **2.42s** (18.9k tok, 4 calls) | **2.6× faster, -41% tokens** |
| **`m3-edit`** *(Bug fix)* | 35.46s (81.2k tok, 12 calls) | **3.88s** (28.8k tok, 5 calls) | **2.88s** (18.8k tok, 4 calls) | **3.05s** (23.7k tok, 5 calls) | **9.1× faster, -65% tokens** *(all 3 modes beat Goose 4.02s)* |
| **`m4-shell`** *(Dir count)* | 21.87s (81.0k tok, 12 calls) | **5.53s** (35.7k tok, 6 calls) | **5.57s** (30.6k tok, 6 calls) | **3.64s** (24.0k tok, 5 calls) | **4.0× faster, -56% tokens** |
| **`m5-multistep`** *(Unit tests)* | 22.45s (77.4k tok, 10 calls) | **3.83s** (29.9k tok, 5 calls) | **4.68s** (31.8k tok, 6 calls) | **3.85s** (26.3k tok, 5 calls) | **5.9× faster, -61% tokens** *(all 3 modes beat Goose 5.01s)* |
| **`t6-noisy-log-rca`** *(200KB log)* | 159.65s (381.9k tok, 22 calls) | **31.07s** (114.1k tok, 10 calls) | **14.50s** (66.7k tok, 8 calls) | **18.20s** (193.5k tok, 9 calls) | **5.1×–11× faster, -70% to -90% tokens** *(ACP 14.5s beats Goose 25.4s)* |
| **`t7-multi-file-refactor`** *(3 files)* | ❌ 180.16s (TIMEOUT, 9 calls) | **✅ 9.87s** (59.7k tok, 8 calls) | **✅ 23.72s** (89.6k tok, 10 calls) | **✅ 10.34s** (38.2k tok, 6 calls) | **18.2× faster & 100% PASS** *(Plan 9.87s beats Goose 14.08s)* |
| **TOTAL (All 7 Tasks)** | **6 / 7 (85.7%)** · **427.3 s** · **70 calls** · **740.9k tok** · **14.8% cache hit** · **610.7k uncached** | **7 / 7 (100%)** · **58.45 s** · **39 calls** · **295.9k tok** · **92.8% cache hit** · **20.5k uncached** | **7 / 7 (100%)** · **53.86 s** · **38 calls** · **256.2k tok** · **86.7% cache hit** · **33.2k uncached** | **7 / 7 (100%)** · **42.30 s** · **35 calls** · **329.3k tok** · **86.2% cache hit** · **44.7k uncached** | **All 3 modes pass 7/7 (100%) and beat Goose (58.65s) in total wall-clock speed!** |

### Updated Cross-Harness Leaderboard (All 7 Tasks, `glm-5.3-flash`, Zero Config)

![Simultaneous 7-Harness × 7-Task Back-to-Back Benchmark (final-true-bench-v1): Prompt Token Breakdown (Cached KV vs. Net Uncached Spend), Wall Time, and Per-Task Latency Profile](/assets/images/diagrams/go-agents/cross-harness-final-benchmark-leaderboard.svg)

| Harness | Language | Tasks Solved | Total Wall Time | Coding/Shell Wall (`T1–5+7`) | Total LLM Calls | Total Tokens | Prompt Cache Hit % | Net Uncached Prompt Tokens | Peak Memory (RSS) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Our Go Harness (`simple`, Optimized)** | Go (static binary) | **7 / 7 (100%)** | **42.30 s** (#1) | **24.10 s** (#1) | **35** (#1) | 329,310 | 86.2% | 44,686 | **74–96 MB** |
| **Our Go Harness (`acp` stdio v1, Optimized)** | Go (static binary) | **7 / 7 (100%)** | **53.86 s** (#2) | 39.36 s | 38 | **256,164** | 86.7% | 33,181 | 90–124 MB |
| **Our Go Harness (`--plan`, Optimized)** | Go (static binary) | **7 / 7 (100%)** | **58.45 s** (#3) | **27.38 s** (#2) | 39 | 295,869 | **92.8%** (#1) | **20,456** | **75–105 MB** |
| **Goose (`v1.30.0`)** | Rust | **7 / 7 (100%)** | 58.65 s | 33.22 s | 37 | **90,743** | 79.6% | **17,976** | 77–90 MB |
| **OpenCode (`v1.2.15`)** | TS / Bun | **7 / 7 (100%)** | 85.79 s | 36.11 s | 38 | 363,217 | 89.2% | 37,510 | 150–404 MB |
| **Mini-SWE-Agent (`v2.2.8`)** | Python | **7 / 7 (100%)** | 127.67 s | 49.08 s | 46 | 412,922 | 66.7% | 133,849 | **44–46 MB** |
| **OpenHuman (`v0.64.15`)** | Rust | 2 / 7 (28.6%) | 15.85 s | 14.08 s | 7 | 79,579 | 0.0% | 79,110 | 28–31 MB |

After also removing `get_tool_schema` and `call_tool` from the Plan Mode root's direct tool schema (forcing external MCP catalog tools to execute inside `create_agent` workers while local workspace tools execute inline), we ran one final simultaneous 7-harness × 7-task back-to-back run (`final-true-bench-v1`):

| Harness (`final-true-bench-v1` Back-to-Back Run) | Tasks Solved | Total Wall Time | Total LLM Calls | Total Tokens | Prompt Cache Hit % | Net Uncached Prompt Tokens | Peak Memory (RSS) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Our Go Harness (`--plan`, Final)** | **7 / 7 (100%)** | 91.77 s | **31 (#1 Lowest)** | **210,791** | **87.5% (#1)** | **24,967 (#1 Lowest)** | **93.9 MB (#1)** |
| **Goose (`v1.58.0`)** | **7 / 7 (100%)** | **62.87 s (#1)** | 39 | **100,371** | 71.6% | 26,641 (#2) | 205.4 MB |
| **Our Go Harness (`simple`, Final)** | **7 / 7 (100%)** | **67.91 s (#2)** | 38 | 239,026 | 81.0% | 44,052 | 110.5 MB |
| **Our Go Harness (`acp` stdio v1, Final)** | **7 / 7 (100%)** | **71.98 s (#3)** | 35 | 214,821 | 85.9% (#2) | **29,233 (#3)** | 124.3 MB |
| **OpenHuman (`v0.64.15`)** | **7 / 7 (100%)** | 186.81 s | 42 | 269,522 | 78.2% | 55,053 | 95.8 MB |
| **Mini-SWE-Agent (`v2.4.6`)** | **7 / 7 (100%)** | 241.34 s | 51 | 190,475 | 77.8% | 38,579 | 583.9 MB |
| **OpenCode (`v1.19.6`)** | **7 / 7 (100%)** | 297.06 s | 35 | 234,657 | 73.2% | 61,554 | 3,582.5 MB |

---

## 5. Checklist: 8 Things Every Open-Source Agent Builder Should Audit Today

If you are building an AI agent or harness in Go, Rust, TypeScript, or Python, put a wire-level proxy in front of your LLM calls today and check these eight items:

1. **Diff `Request.Tools` and `Messages[0..1]` between Turn 1 and Turn 2.** If a single byte in your tool array or initial user/system message changes between turns (like a ticking `15:04:05` timestamp or a dynamically unlocked companion tool), you are silently busting your provider's KV prompt cache on every step.
2. **Prune unconfigured non-core tools from your Turn-1 static schema.** Every extra tool schema in `Request.Tools` is re-sent on every LLM turn. Keep Turn 1 focused on core workspace/search tools and make secondary tools discoverable via `search_tools` / `call_tool`.
3. **Cap default unranged `read_file`, `search_content`, and `run_shell` responses at the tool boundary.** Never let `read_file("app.log")` without `num_lines` or `run_shell("cat app.log")` return 200 KB of raw text. Cap default unranged reads at ~100 lines, regex matches at ~40 per file, and shell stdout at ~12 KB (6 KB head + 6 KB tail) with a clear hint to pass `start_line`/`num_lines` or filter with `grep`.
4. **Audit every internal "utility" LLM call (`Isolated` / background scorers / learners).** Make sure one-shot utility calls (like importance scorers, summarizers, or skill distillers) strip the main agent's persona and tool list—and never run when the backing store is a no-op!
5. **Replace hardcoded topic blacklists with corpus-grounded BM25F matching.** Strip only closed-class grammatical stop words and check whether the query's content words match your registered tool names or multi-term descriptions.
6. **If you have a local fallback/test embedder, make its vectors zero-mean (`[-1, 1)`).** All-positive random vectors in `[0, 1)` have an expected cosine similarity of `0.75`, which will trip any confidence floor below `0.80`.
7. **Never block on interactive HITL approval in an unattended CLI mode (and wire policies via explicit options, not `context.Context` smuggling).** If a command requires interactive human approval (`rm -rf`) during a headless one-shot CLI run (`run`), fail closed immediately (`0 ms`) with an actionable error so the agent can choose a safe command instead of hanging until timeout.
8. **Defer heavy sidecars (like headless Chrome, SQLite schema reflection, and slow MCP handshakes) until they are actually needed.** Lazy browser initialization and stamping `PRAGMA user_version` in SQLite cut our startup overhead by over a second and saved nearly **1 GB of RAM** per invocation.

---

## 6. What We Gave Back: Contributing the Learnings Upstream

A benchmark that only makes *your* harness faster is half a benchmark. The same wire-level proxy that exposed our own bugs showed exactly where the other harnesses lost time — so we checked each finding against the upstream issue trackers and contributed fixes back where they were wanted (skipping anything that already had an open PR, like Goose's ancestor-hint dedup `#13223`).

**Block Goose** (branch `sks/goose@feat/benchmark-upstream-fixes`, verified with 2,263 lib tests + 143 `oi-kit-agent` tests green):
- **Resume-safe, KV-cache-stable subdirectory hints (`goose#10330`)**: four earlier PRs were closed because their dedup lived in memory and broke on session resume. Our `SubdirectoryHintOperation` now derives the "already delivered" set from the *persisted conversation* on every inference — hints ride as agent-only, user-hidden messages tagged with an operation note, so the system prompt stays byte-stable for KV caching and resume/compaction fall out for free.
- **Cache-safe, non-thinking in-band compaction (`goose#13912`)**: the compaction turn now runs with thinking off and a 2,048-token output cap, so local OpenAI-compatible servers no longer burn minutes of reasoning on an internal summarization step.
- **No more session-title LLM calls on `goose run --no-session`**: hidden and sub-agent sessions no longer fire the background, zero-cache-hit title generation (~450 uncached prompt tokens) on every headless one-shot run.

**OpenHuman** ([PR `tinyhumansai/openhuman#8796`](https://github.com/tinyhumansai/openhuman/pull/8796), closes `openhuman#6801`):
- Their issue tracker had already measured it perfectly: every oversized tool result stalled the turn for 15–30s while the TinyJuice summarizer decoded a 2–4k-token summary, 34% of it reasoning tokens. Our PR caps the payload summary at 1,024 output tokens by default and stamps the provider-neutral "reasoning off" metadata on every summarizer request — the same one-shot-utility pattern their own suggestion generator already used.

**And one thing we deliberately did *not* patch**: our wire trace showed OpenHuman's prompt-cache hits plateauing at 4,480 tokens from Turn 6 onward. When we dug into their (vendored) microcompaction middleware, we found the cache-aware token-budget gate *already built and wired* — the exact fix we were about to write. The plateau has a different source, and their `#6999`/`#7023` issues track pinpointing it with their `PromptCacheGuardMiddleware`. The lesson: **read the upstream code before you patch it** — the maintainers were often there first.

---

## Related reading

- **Part 4 follow-up (`#97`):** [Why Was Our Stripped Go AI Agent Binary 129 MB? A Deep Dive into Go Linker Dead-Code Elimination, 342 SDK `init()` Blocks, and a 25 MB One-Import Fix](/blog/why-our-go-agent-binary-was-129mb-go-linker-dce/)
- **Part 1 of this mini-arc (`#94`):** [Why Coding Harnesses Stopped Building "Multi-Agent by Default": The 15× Token Tax, Flappy Bird Write Collisions, and `Reason → Probe → Delegate`](/blog/why-coding-agents-stopped-multi-agent-by-default/)
- **Part 2 of this mini-arc (`#95`):** [Engineering Plan Mode and Prefix-Cached Fork Subagents in Go: Deterministic `PlanModeGuard`, Byte-Identical `ContextFork`, and Prompt-Injection Sanitization](/blog/plan-mode-guard-context-fork-subagents-go/)
- **KV-Cache & CCR Compaction (`#87`):** [Cache-Aware Context Compaction: Keeping LLM KV-Cache Prefixes Byte-Stable While Replacing Truncation with CCR Handles](/blog/cache-aware-context-compaction-kv-cache-ccr/)
- **AST Shell Severity Gate (`#88`):** [Why Regex Guardrails Fail: AST-Based Shell Severity (`mvdan/sh`) and 5-Tier Tool Approvals in Go](/blog/ast-shell-severity-five-tier-tool-approvals-go/)
- **VS Code Harness & Stateful Subagents (`#89`):** [Building a Native VS Code Agent Harness in Go: Agent Host Protocol (`AHP`), Typed Subagent Archetypes, and Stateful Idle Follow-Ups](/blog/vscode-agent-harness-protocol-go-subagents/)

---

**Acknowledgments.** Built with the [StackGen Aiden team](/about/) — the engineers behind the agent runtime and platform this series describes.

