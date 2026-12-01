# Context Engineering for Long-Running Go AI Agents: Cache-Aware Context Compaction (CCR), `Pensieve` Self-Pruning Memory, Opaque Cursor Spill Paging, and the VS Code Agent Harness Protocol (AHP)

**Author:** Sabith K Soopy (Founding Principal Engineer, StackGen; `@sks`)  
**Target Venues:** AGNTCon + MCPCon North America 2027 · AI Context New York 2027 · Visual Studio Live! & AI Live! 2027 · AI & Copilot Summit 2027 · Arc of AI 2027  
**Open-Source Upstream Contributions:**
- **`trpc-group/trpc-agent-go` (★1,950+):** 16+ merged PRs + [`PR #2097` (*Pensieve context self-pruning*)](https://github.com/trpc-group/trpc-agent-go/pull/2097), [`PR #2128` (*GORM memory service*)](https://github.com/trpc-group/trpc-agent-go/pull/2128), [`PR #2616` (*Langfuse `cost_details`*)](https://github.com/trpc-group/trpc-agent-go/pull/2616)
- **`mark3labs/mcp-go` (★9,267+):** [`Merged PR #109`](https://github.com/mark3labs/mcp-go/pull/109) (preserving JSON Schema numeric constraints) & [`Peer Review #168`](https://github.com/mark3labs/mcp-go/pull/168)
- **`docker/mcp-registry`:** [`Merged PR #227`](https://github.com/docker/mcp-registry/pull/227)
- **`microsoft/vscode` (★195,915+):** [`PR #350256`](https://github.com/microsoft/vscode/pull/350256) (preserving Gemini `thought_signature` in BYOK agent flows)
- **Engineering Monographs:** [`productionnotes.dev/blog/cache-aware-context-compaction-kv-cache-ccr/`](https://productionnotes.dev/blog/cache-aware-context-compaction-kv-cache-ccr/) · [`productionnotes.dev/blog/vscode-agent-harness-protocol-go-subagents/`](https://productionnotes.dev/blog/vscode-agent-harness-protocol-go-subagents/) · [`productionnotes.dev/blog/pensieve-memory/`](https://productionnotes.dev/blog/pensieve-memory/) · [`productionnotes.dev/blog/cursor-paging-spilled-agent-tool-output/`](https://productionnotes.dev/blog/cursor-paging-spilled-agent-tool-output/)

---

## Abstract

Long-running autonomous coding and Site Reliability Engineering (`SRE`) agents operating over large Model Context Protocol (`MCP`) tool catalogs ($40+$ tools) and high-volume observability payloads ($100\text{--}350+\text{ KB}$ per tool call) face three compounding systems bottlenecks: (1) **Byte-0 Attention KV-Cache Invalidation**, where dynamic mid-turn tool filtering, non-deterministic map serialization, or system-prompt memory injection mutates the prompt prefix and destroys $75\text{--}90\%$ cached-token cost and latency discounts; (2) **Destructive Truncation Retry Loops**, where slicing large tool outputs with `"[omitted content not recoverable]"` or applying naive regex grep to spilled JSON files causes reasoning models to either retry the same tool $3\text{--}5\times$ or mistake truncated metadata for absent production signal; and (3) **One-Shot Subagent Amnesia**, where terminating delegated child subagents after Turn 0 forces follow-up turns to re-ingest the entire workspace from cold context.

This paper presents four cohesive systems-engineering primitives implemented in our production Go agent runtime and harness (built on `trpc-agent-go`): (1) **Byte-Stable KV-Cache Prefix Management** with `PrefixDivergenceTotal` SHA-256 segment telemetry and ephemeral tail memory injection (`<memory-context>`); (2) **Content-Addressed Compaction & Retrieval (`CCR`)** and **Opaque Cursor Spill Paging**, which shape oversized tool outputs deterministically at birth into immutable `⟦ccr:<sha256>⟧` handles queried via zero-LLM `tidwall/gjson` and UAX#29 BM25 tools—reducing multi-turn token consumption by **$2.6\times$** and wall-clock latency by **$2.3\times$**; (3) **`Pensieve` Four-Tier Memory** with agent-driven context self-pruning (`trpc-agent-go#2097`); and (4) a native Go implementation of Microsoft's JSON-RPC 2.0 **VS Code Agent Host Protocol (`AHP`)** featuring typed subagent archetypes, stateful `running → idle` multi-turn subagent reuse, and per-subagent Git worktree isolation.

---

## 1. The Physics of Left-to-Right LLM KV-Cache Prefixes

Modern frontier LLM inference engines (Anthropic `cache_control`, OpenAI `prompt_cache_key`, Gemini context caching) serialize an agent turn request into a single ordered token sequence:

$$\mathcal{P}_N = \underbrace{\text{Serialize}(\text{Tools})}_{\text{Block 1 (Byte 0)}} \;\Vert\; \underbrace{\text{SystemPrompt}}_{\text{Block 2}} \;\Vert\; \underbrace{\tau_1 \Vert \tau_2 \Vert \dots \Vert \tau_{N-1}}_{\text{Block 3 (Committed History)}} \;\Vert\; \underbrace{\Delta_N}_{\text{Tail}}$$

Because transformer self-attention causal masks depend on every preceding token, a cached Key-Value (`KV`) block at offset $k$ can be reused on Turn $N$ **if and only if every byte in $[0, k)$ is identical to Turn $N-1$**.

### 1.1 The $9.3\times$ Cost Penalty of Dynamic Mid-Turn Tool Shrinking

Let $T_{\text{tools}}$ denote the token length of the full registered tool catalog ($42$ MCP and built-in tools $\approx 4,500\text{ tokens}$), $T_{\text{shrunk}}$ denote a dynamically filtered subset on Turn $N$ ($14$ tools $\approx 1,500\text{ tokens}$), $T_{\text{hist}}$ denote the accumulated conversation history prior to Turn $N$ ($40,000\text{ tokens}$ on Turn 4), and $\alpha = 0.10$ denote the cached input token billing multiplier ($90\%$ discount).

If the runtime dynamically shrinks `Request.Tools` from $42$ to $14$ tools on Turn 4, Block 1 mutates at byte 0, invalidating the KV cache across both Block 1 and Block 3 ($T_{\text{hist}}$):

$$\begin{aligned}
C_{\text{dynamic\_shrink}} &= 1.0 \cdot T_{\text{shrunk}} + 1.0 \cdot T_{\text{hist}} = 1,500 + 40,000 = 41,500\text{ effective full-price tokens} \\
C_{\text{byte\_stable}} &= \alpha \cdot T_{\text{tools}} + \alpha \cdot T_{\text{hist}} = 0.10(4,500) + 0.10(40,000) = 4,450\text{ effective full-price tokens}
\end{aligned}$$

Attempting to "save" $3,000$ tool-schema tokens via mid-turn dynamic filtering increases effective input token cost on Turn 4 by **$9.33\times$** and forces a full quadratic prefill of all $40,000$ history tokens.

### 1.2 Architectural Invariants for Prefix Stability in Go

To guarantee byte-stability across turns, our Go runtime enforces four invariants:
1. **Lexicographical Tool & Schema Serialization (`internal/toolorder`):** Because Go `map[string]any` iteration order is randomized by design, both the `Request.Tools` slice and every nested JSON Schema `properties` map are sorted lexicographically prior to JSON marshaling.
2. **Capability-Gated Tool Freezing:** Companion tools (`read_agent`, `write_agent`, `list_agents`, `tool_result_query`, `tool_result_retrieve`) are registered at session initialization rather than toggled in and out mid-run. Mid-turn tool pruning is restricted exclusively to local non-caching endpoints (e.g., local Ollama models) where raw context window capacity is the bottleneck.
3. **Ephemeral Tail Memory Injection (`<memory-context>`):** Injecting per-turn vector memory recall or wall-clock timestamps into the system prompt mutates Block 2 on every turn. Instead, pre-turn recall is attached as a non-persisted `EphemeralContextMessage` at the **tail** ($\Delta_N$) of the active turn request and stripped by `session.Service` before $\tau_N$ is committed to Block 3.
4. **Continuous Prefix-Divergence Telemetry (`PrefixDivergenceTotal`):** Before each model invocation, the runtime records $\langle H(\text{Block 1}), H(\text{Block 2}), H(\text{Block 3}) \rangle$ (SHA-256) and emits an OpenTelemetry counter `PrefixDivergenceTotal{segment}` whenever Block 1 or Block 2 mutates or Block 3 fails to prefix-extend the prior turn's history.

---

## 2. Content-Addressed Compaction & Retrieval (`CCR`) and Opaque Cursor Spill Paging

When a tool returns a massive payload (e.g., a $180\text{ KB}$ Kubernetes JSON manifest, a 14-file unified `git diff`, or a $345\text{ KB}$ batched PromQL response), naive runtimes commit one of three errors:
- **Destructive Slicing (`"[omitted content not recoverable]"`):** Triggers $3\text{--}5\times$ redundant retry calls by reasoning models attempting to uncover truncated tail errors.
- **Retroactive Sliding-Window Summarization:** Rewriting Turn 2's tool output on Turn 6 mutates Block 3 ($\tau_2' \neq \tau_2$) and invalidates the KV cache for Turns $3, 4, 5$.
- **Naive Regex Grep on Spilled JSON:** In a $345\text{ KB}$ multi-query PromQL response spilled to disk, grepping for `"name": "cpu_usage"` matches pod label metadata headers while missing the numerical `series[]` arrays—causing the agent to hallucinate that every pod is **Unavailable**.

### 2.1 Shape Once at Birth: The `⟦ccr:<sha256>⟧` Contract

To preserve prefix immutability while guaranteeing zero data loss, compaction must execute **deterministically at the moment the tool result is born**, prior to entering $\tau_N$:

1. **Content-Addressed Storage (`CCRStore`):** Any tool output exceeding the inline threshold ($8\text{ KB}$) is hashed with SHA-256 and stored in a thread-safe expirable LRU (`hashicorp/golang-lru/v2/expirable`) backed by workspace-contained disk spill files under handle `⟦ccr:<sha256>⟧`.
2. **Deterministic Zero-LLM Shapers (`JSON`, `Diff`, `Search`, `Code`, `Log`):** A type-routed shaper (grapheme-cluster safe via `rivo/uniseg`) extracts a $\sim 3\text{ KB}$ structural skeleton (top-level JSON keys/array lengths, per-file diff line stats shutting out `go.sum` lockfile noise, or error-severity log histograms) paired with the `⟦ccr:<sha256>⟧` handle. This shaped view is committed **once** into $\tau_N$ and never mutated on later turns.
3. **Zero-LLM On-Demand Inspection Tools:**
   - `tool_result_query(handle, mode, query)`: Executes structured **`tidwall/gjson`** path expressions, regular expressions, or **UAX#29 tokenized BM25** ranking directly against the stored payload in microseconds without invoking an LLM.
   - `tool_result_retrieve(handle, start_line, end_line)`: Retrieves exact line or byte slices.

### 2.2 Opaque Cursor Paging for Spilled External MCP Payloads

For external MCP integrations that spill multi-query payloads (`spill_id`), we enforce a strict **Opaque Cursor Paging Contract**:
- The originating tool sets `completeness: "truncated"` and populates `inventory.result_names[]`.
- The agent calls `search_spill(spill_id, result_name)` to jump directly to a named result or page sequentially via the server-supplied `next_cursor` token until `next_cursor` is omitted. Oversized search pages shrink in place rather than creating nested spill hops.

| Metric (Multi-Turn SRE & Code Debugging Benchmarks) | Naive Dynamic Tool Shrink + 8 KB Truncation | Byte-Stable Prefix + `⟦ccr:sha256⟧` + Cursor Paging | Improvement |
|---|---|---|---|
| **Effective Billed Input Tokens per Investigation** | $1.00\times$ (baseline) | **$0.38\times$** | **$2.6\times$ reduction** |
| **End-to-End Investigation Wall-Clock Time** | $1.00\times$ (baseline) | **$0.43\times$** | **$2.3\times$ faster** |
| **Redundant Tool Retry Loops on Large Outputs** | $3.4$ retries / session | **$0.2$ retries / session** | **$-94\%$ retry waste** |

---

## 3. `Pensieve`: Four-Tier Memory with Decay and Context Self-Pruning (`trpc-agent-go#2097`)

Standard Retrieval-Augmented Generation (`RAG`) treats all stored text as uniform chunks ranked solely by cosine similarity—frequently injecting stale operational observations or failed debugging transcripts into a 128k context window. **`Pensieve`** partitions agent memory into four distinct lifetimes:

1. **Working Memory (Task-Scoped Blackboard):** Key-value store shared across parent and child nodes within a single `ReAcTree` session and purged upon task completion.
2. **Episodic Memory (Outcome-Validated & Decay-Ranked):** Records past task trajectories scored by semantic similarity $\times$ exponential temporal decay $\times$ importance. Crucially, episodes are labeled `pending`, `validated_success`, or `failed`. Failed episodes are compressed via a verbal **Reflexion** step (*what was tried, why it failed, what to try instead*) rather than storing raw failed command transcripts that contaminate future prompts.
3. **Cross-Session Notes (Durable Environment Facts):** Non-decaying operational facts (e.g., cluster topologies, on-call schedules) scrubbed of credentials and PII via deterministic topology-preserving placeholders (`[INTERNAL_IP_1]`).
4. **Skills (Distilled Procedural Runbooks):** Versioned markdown procedures asynchronously distilled from validated successful episodes.

In **`trpc-group/trpc-agent-go#2097`**, we upstreamed an agent-invocable **Context Self-Pruning** mechanism allowing long-running agents to checkpoint and fold completed subgoal tool sequences into concise summary nodes when transitioning between investigation phases.

---

## 4. Native VS Code Agent Harness in Go: Agent Host Protocol (`AHP`) & Stateful `Idle` Subagents

To bridge our Go runtime directly into VS Code's native Agent Host without maintaining bespoke webview extensions, we implemented Microsoft's JSON-RPC 2.0 **[Agent Host Protocol (`AHP`)](https://microsoft.github.io/agent-host-protocol/)** over `stdio` and WebSocket (`/ahp?tkn=...`):

1. **Replayable Sequenced Channels & `--stub-expert` CI Verification:** The Go AHP server multiplexes `root`, `session`, and `chat` channels with monotonic action sequence numbers and a bounded ring buffer, replaying missed actions on WebSocket `reconnect`. A deterministic `--stub-expert` flag enables `go test -race` to validate protocol negotiation (`1.2.0`), streaming reasoning timers, cancellation, and HITL tool confirmations (`chat/toolCallConfirmed`) in milliseconds in CI.
2. **Typed Subagent Archetypes (`agent_type`):** Replaces hallucination-prone free-form `tool_names[]` arrays with pre-validated archetypes (`explore`, `task`, `general-purpose`, `code-review`, `security-review`), binding `explore` and `code-review` to a strict `SeverityRead` ceiling and routing `explore`/`task` to fast lightweight models automatically.
3. **Stateful `running → idle` Multi-Turn Subagents & Git Worktrees:** Instead of destroying a child subagent's session after Turn 0, completed subagents transition to an **`idle`** state—retaining their transcript and **warm LLM KV cache**. The parent agent wakes an idle child for follow-up queries via `write_agent(agent_id, message)` and retrieves only new turns via `read_agent(agent_id, since_turn=1)`, while mutating subagents execute inside isolated Git worktrees (`.worktrees/<agent-id>`) created via `git worktree add`.

---

## References

1. Sabith K Soopy, *"Cache-Aware Context Compaction: Keeping LLM KV-Cache Prefixes Byte-Stable While Replacing Truncation with CCR Handles,"* Production Notes (`productionnotes.dev`), November 2026. [https://productionnotes.dev/blog/cache-aware-context-compaction-kv-cache-ccr/](https://productionnotes.dev/blog/cache-aware-context-compaction-kv-cache-ccr/)
2. Sabith K Soopy, *"Building a Native VS Code Agent Harness in Go: Agent Host Protocol (AHP), Typed Subagent Archetypes, and Stateful Idle Follow-Ups,"* Production Notes, November 2026. [https://productionnotes.dev/blog/vscode-agent-harness-protocol-go-subagents/](https://productionnotes.dev/blog/vscode-agent-harness-protocol-go-subagents/)
3. Sabith K Soopy, *"Pensieve — Memory Management for AI Agents That Actually Forget,"* and *"Cursor Paging for Spilled Agent Tool Output,"* Production Notes, June–September 2026. [https://productionnotes.dev/blog/pensieve-memory/](https://productionnotes.dev/blog/pensieve-memory/)
4. Microsoft, *Agent Host Protocol (AHP) Specification*. [https://microsoft.github.io/agent-host-protocol/](https://microsoft.github.io/agent-host-protocol/)
5. tRPC-Go Community & Sabith K Soopy, *`trpc-group/trpc-agent-go` Pull Request #2097 (Pensieve Context Self-Pruning) and 16+ Merged Runtime Contributions*. [https://github.com/trpc-group/trpc-agent-go/pulls?q=author%3Asks](https://github.com/trpc-group/trpc-agent-go/pulls?q=author%3Asks)
