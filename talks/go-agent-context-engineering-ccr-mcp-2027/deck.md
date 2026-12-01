---
marp: true
theme: production-notes
title: "Context Engineering for Long-Running Go AI Agents: CCR, Pensieve, Spills & AHP"
description: "Cache-Aware Context Compaction (CCR), Pensieve Self-Pruning Memory, Opaque Cursor Spill Paging, and VS Code Agent Harness Protocol in Go — AGNTCon + MCPCon / AI Context NY / VS Live / AI & Copilot Summit 2027"
size: 16:9
paginate: true
footer: 'Sabith K Soopy · productionnotes.dev · trpc-agent-go (#2097) · mark3labs/mcp-go (#109)'
---

<!-- _class: title-slide -->

# Context Engineering for Long-Running Go AI Agents

## Cache-Aware Context Compaction (CCR), `Pensieve` Self-Pruning Memory, Opaque Cursor Spill Paging & VS Code Agent Harness Protocol

Sabith K Soopy · Founding Principal Engineer, StackGen  
AGNTCon + MCPCon · AI Context NY · Visual Studio Live! · AI & Copilot Summit · Arc of AI 2027

<!-- SPEAKER 0:45 — Open with the paradox: the most expensive optimization in our Go agent runtime was a feature designed to save tokens -->

---

## The Tokenomics Trilemma of Long-Running Agents

When an autonomous coding or SRE agent runs for 20+ turns across 40+ MCP tools, it hits a brutal three-way wall:

1. **The Byte-0 KV-Cache Bust:** Dynamically filtering `Request.Tools` mid-run or injecting recalled memories into the system prompt mutates the prompt prefix and destroys **90% LLM KV-cache hit discounts**
2. **The Destructive Truncation Loop:** Slicing a 180 KB JSON/Diff output at 8 KB with `"[omitted content not recoverable]"` blinds the model to tail errors — triggering **3–5 retry calls (`2.6×` token burn)**
3. **One-Shot Subagent Amnesia:** Tearing down child subagents after Turn 0 forces follow-up questions to re-read the entire codebase from scratch

<!-- SPEAKER 1:05 — Frame the 3 concrete engineering bottlenecks we solved in our Go agent runtime -->

---

## Trap 1: Why "Saving 3,000 Tool Tokens" Costs You 40,000 Cached Tokens

LLM attention KV caches (`Anthropic cache_control`, `OpenAI prompt_cache_key`, `Gemini context caching`) match **strictly left-to-right**:

$$\text{Prefix} = \underbrace{\text{Tools JSON}}_{\text{Block 1 (Byte 0)}} \;\Vert\; \underbrace{\text{System Prompt}}_{\text{Block 2}} \;\Vert\; \underbrace{\text{Turn } 1 \dots \text{Turn } (N-1)}_{\text{Block 3}} \;\Vert\; \underbrace{\text{Turn } N \text{ Delta}}_{\text{Tail}}$$

Look at Turn 4 of an investigation (`40,000` history tokens, `4,500` tool schema tokens):

| Strategy on Turn 4 | Tool Tokens | History Tokens | Billed Equivalent (at `0.1×` cache read) | Prefill Compute |
|--------------------|-------------|----------------|------------------------------------------|-----------------|
| **Dynamic tool shrink (42 → 14 tools)** | `1,500` (`1.0×` bust!) | `40,000` (`1.0×` bust!) | **41,500 full-price tokens** | 100% recomputed |
| **Byte-stable sorted tool set (42 tools)** | `4,500` (`0.1×` = `450`) | `40,000` (`0.1×` = `4,000`) | **4,450 full-price equiv.** | **~90% skipped** |

Shrinking `Request.Tools` mid-run cost **`9.3×` more effective input tokens**!

<!-- SPEAKER 1:15 — Walk the math: mutating Block 1 invalidates Block 2 and Block 3 downstream -->

---

![w:920](../../assets/images/diagrams/go-agents/kv-cache-prefix-ccr-architecture.svg)

<!-- SPEAKER 0:50 — Visual comparison: Naive dynamic tool shrink + truncation vs Byte-stable prefix + CCR handles -->

---

## Four Rules for Byte-Stable KV-Cache Prefixes in Go

1. **Deterministic Lexicographical Tool & Schema Sorting (`internal/toolorder`):**
   - Never serialize `Request.Tools` from raw Go `map[string]tool.Tool` iteration order!
2. **Three-Point Cache Breakpoints + `PromptCacheKey` (`trpc-agent-go`):**
   - Pin breakpoints at (a) final tool schema, (b) final static system block, and (c) latest committed turn boundary
3. **Capability-Gated Tool Shrinking:**
   - Freeze `Request.Tools` on cache-capable frontier models; only shrink mid-run on non-caching local models
4. **Ephemeral Tail Memory Injection (`<memory-context>`):**
   - Never splice timestamps or vector recall into the system prompt; attach recall as a non-persisted `EphemeralContextMessage` at the **active turn tail** and strip before saving history!

<!-- SPEAKER 1:05 — Explain why per-turn vector memory recall must go at the tail, never the system prompt -->

---

## Instrumenting Silent Cache Busts: `PrefixDivergenceTotal`

Don't wait for the monthly LLM invoice to discover a middleware broke your prefix cache.  
Before every model call, hash the three prefix segments in Go:

```go
type PrefixFingerprint struct {
    ToolsHash        string // SHA-256 of canonical sorted Request.Tools JSON
    SystemPromptHash string // SHA-256 of static system prompt blocks
    PriorHistoryHash string // SHA-256 of committed turns [0 .. N-1]
}
```

If `prev.ToolsHash != curr.ToolsHash` or `!strings.HasPrefix(curr.PriorHistoryHash, prev.PriorHistoryHash)` on Turn $N$:
- Emit an OpenTelemetry counter **`PrefixDivergenceTotal{segment="tools|system|history"}`**
- Pinpoints the exact middleware that mutated the prefix before the benchmark finishes.

<!-- SPEAKER 0:55 — Concrete Go telemetry snippet that every agent runtime builder can copy tomorrow -->

---

## Trap 2: Why `"Omitted Content Not Recoverable"` Causes Retry Loops

What happens when a batched PromQL query returns `345 KB` of JSON or `kubectl get pods -o json` returns `180 KB`?

- **Failure Mode A — Destructive Truncation:** Slicing at `8 KB` with `"[omitted content not recoverable]"` makes reasoning models distrust the partial view and loop 3–5 times (`2.6×` token burn)
- **Failure Mode B — Regex Grep on Spilled JSON:** Grepping a `345 KB` PromQL spill for `"name": "cpu_usage"` matches pod metadata headers while missing `series[]` values — causing the agent to falsely declare every pod **Unavailable**!
- **Failure Mode C — Sliding-Window History Rewriting:** Summarizing Turn 2 on Turn 6 mutates Block 3 of the prefix and **busts the KV cache for Turns 3, 4, and 5**

<!-- SPEAKER 1:05 — Connect the 3 oversized-output failure modes -->

---

![w:900](../../assets/images/diagrams/july-workflows/spill-completeness-contract.svg)

<!-- SPEAKER 0:45 — Diagram: Why truncated preview without completeness contract looks like absent signal -->

---

## Solution A: Content-Addressed Compaction & Retrieval (`CCR`)

**Shape once at birth, store by `SHA-256`, query without an LLM:**

1. **Intercept at Tool Birth (`> 8 KB`):** Before the tool result ever enters the committed turn history, hash the raw bytes into an expirable LRU + disk store under **`⟦ccr:<sha256>⟧`**
2. **Deterministic Zero-LLM Shapers (`JSON`, `Diff`, `Search`, `Code`, `Log`):**
   - Grapheme-safe (`rivo/uniseg`) structural skeleton (`~3 KB`) + `⟦ccr:<sha256>⟧` handle committed **once** to the transcript — **prefix stays immutable forever!**
3. **On-Demand Zero-LLM Retrieval Tools:**
   - `tool_result_query`: Queries the `⟦ccr:sha256⟧` payload via **`tidwall/gjson` paths**, regex, or **UAX#29 BM25 ranking**
   - `tool_result_retrieve`: Fetches exact line or byte ranges

Cuts multi-turn token consumption by **`2.6×`** and wall-clock time by **`2.3×`**.

<!-- SPEAKER 1:10 — Explain why shaping at birth preserves the KV cache for all future turns -->

---

## Solution B: Opaque Cursor Paging for Spilled MCP Payloads

When an MCP integration spills a massive multi-query response (`spill_id`), enforce the **Opaque Cursor Paging Contract**:

| Step | Agent Action | Server Guarantee |
|------|--------------|------------------|
| **1. Originating Tool** | Returns preview + `spill_id` + `completeness: "truncated"` | Explicit inventory (`result_names[]`) so agent knows what exists |
| **2. Page 1 Recovery** | Calls `search_spill(spill_id)` (or jumps via `result_name`) | Returns budget-fitted chunk + opaque `next_cursor` |
| **3. Subsequent Pages** | Passes `next_cursor` unchanged until omitted | Never creates nested `spill_id` hops; shrunk in place |

**Rule:** Primary recovery is opaque cursor paging or `result_name` indexing — regex grep is strictly a secondary probe.

<!-- SPEAKER 0:55 — Walk the 3-step cursor paging contract that prevents the "every pod Unavailable" hallucination -->

---

![w:880](../../assets/images/diagrams/sept/tool-output.svg)

<!-- SPEAKER 0:35 — Visual of cursor-paged tool output recovery -->

---

## Solution C: `Pensieve` Self-Pruning Memory (`trpc-agent-go#2097`)

Standard RAG stuffs the top-40 similar chunks into a 128k context window—even when 35 are stale or failed attempts from yesterday.

We built **`Pensieve`** around **four distinct memory lifetimes** + **agent-driven context self-pruning**:

| Memory Tier | Lifetime & Decay | Validation & Pruning Contract |
|-------------|------------------|-------------------------------|
| **1. Working Memory** | Single task blackboard | Shared across `ReAcTree` nodes; wiped on task end |
| **2. Episodic Memory** | Decays by recency × importance | **Validated successes** vs. **Reflexion-summarized failures** (no raw failed stack dumps!) |
| **3. Cross-Session Notes** | Persistent until updated/deleted | Canonical cluster/env facts (`k8s_cluster_prod`); PII-redacted |
| **4. Reusable Skills** | Distilled post-task procedures | Versioned markdown runbooks discovered semantically |

And via **`trpc-agent-go#2097`**, the agent invokes a self-pruning tool to fold completed investigation branches into compact checkpoints!

<!-- SPEAKER 1:10 — Highlight Pensieve's 4 memory lifetimes and our upstream PR #2097 in trpc-group/trpc-agent-go -->

---

![w:900](../../assets/images/diagrams/june-operations/memory-lifetimes.svg)

<!-- SPEAKER 0:40 — Diagram of the 4 Pensieve memory lifetimes -->

---

## From Backend Runtime to Native VS Code Agent Harness (`AHP`)

How do you bring a Go agent runtime directly into VS Code's native chat, reasoning timers, subagent thread tree, and inline HITL approval cards?

Implement Microsoft's JSON-RPC 2.0 **[Agent Host Protocol (`AHP`)](https://microsoft.github.io/agent-host-protocol/)** in Go (`stdio` & WebSocket `/ahp?tkn=...`):

- **Versioned Replayable Channels (`root`, `session`, `chat`):** Monotonic sequenced actions with ring-buffer replay on WebSocket `reconnect`
- **Producer-Timed Reasoning Streams:** Translates internal Go `AG-UI` events into AHP `dispatchAction` frames
- **Live Subagent Child Chats (`ahp-chat:/<subagent-uuid>`):** Clicking a subagent pill in VS Code streams the child's live transcript
- **Native HITL Confirmation Bridge (`chat/toolCallConfirmed`):** Resolves the Go runtime's 5-Tier AST / OPA approval channel directly from the IDE card!

<!-- SPEAKER 1:10 — Show how a pure-Go runtime mounts natively into VS Code via AHP JSON-RPC 2.0 -->

---

![w:920](../../assets/images/diagrams/go-agents/ahp-vscode-harness-stateful-subagents.svg)

<!-- SPEAKER 0:50 — Walk the full Go VS Code Agent Harness architecture: AHP JSON-RPC 2.0 + Typed Archetypes + Stateful Idle Subagents -->

---

## Closing the Subagent Loop: Typed Archetypes, Stateful `Idle` Reuse & Git Worktrees

Three harness primitives that eliminated multi-agent token waste and workspace corruption:

1. **Typed Subagent Archetypes (`agent_type` instead of free-form `tool_names[]`):**
   - `explore` & `code-review` (Read-only ceiling, fast lightweight model)
   - `task` (Test/build runner, concise success or full failure output)
   - `general-purpose` (Full capability + isolated worktree option)
2. **Stateful `running → idle` Multi-Turn Subagents:**
   - Completed subagents transition to **`idle`** instead of terminating — retaining their session transcript & **warm KV cache**!
   - Parent wakes them via `write_agent(agent_id, follow_up)` and reads only the delta via `read_agent(agent_id, since_turn=1)`
3. **Per-Subagent Git Worktree Isolation (`.worktrees/<agent-id>`):**
   - Parallel mutating subagents never corrupt each other's uncommitted files

<!-- SPEAKER 1:10 — Explain why keeping completed subagents in an idle state preserves their KV cache for follow-up turns -->

---

## Five Context-Engineering Takeaways for Agent Builders

1. **Keep `Request.Tools` and system prompts byte-stable** on caching providers — a mid-run tool shrink costs up to `9.3×` more effective input tokens
2. **Inject per-turn memory recall ephemerally at the turn tail** (`<memory-context>`) and strip it before persisting history
3. **Shape oversized tool outputs once at birth into `⟦ccr:<sha256>⟧` handles** with zero-LLM `tidwall/gjson` & BM25 query tools (`2.6×` token reduction)
4. **Separate memory lifetimes (`Pensieve`)** and let agents checkpoint completed branches (`trpc-agent-go#2097`)
5. **Transition finished subagents to `idle`** (not terminated) so follow-ups reuse the child's warm KV cache over the VS Code Agent Host Protocol (`AHP`)

<!-- SPEAKER 0:55 — Hold for screenshot: 5 concrete rules for Go & MCP agent builders -->

---

<!-- _class: title-slide -->

# Thank You & Open-Source Links

**90-Part Go AI Agent Engineering Series:** [productionnotes.dev](https://productionnotes.dev/)  
**Key Deep Dives:** [Cache-Aware Context Compaction (CCR)](/blog/cache-aware-context-compaction-kv-cache-ccr/) · [VS Code Agent Harness Protocol in Go](/blog/vscode-agent-harness-protocol-go-subagents/) · [Pensieve Memory](/blog/pensieve-memory/) · [Opaque Cursor Spill Paging](/blog/cursor-paging-spilled-agent-tool-output/)  
**Upstream Contributions:** `trpc-group/trpc-agent-go` (16+ merged PRs + `#2097` Pensieve) · `mark3labs/mcp-go#109` · `microsoft/vscode#350256`

Sabith K Soopy · [@sks](https://github.com/sks) · Founding Principal Engineer, StackGen

<!-- SPEAKER 0:30 — Thank audience and open floor for Q&A -->
