# Spoken Presentation Script — Talk E: Context Engineering, CCR, `Pensieve`, MCP Spills & VS Code AHP in Go

**Title:** *Context Engineering for Long-Running Go AI Agents: Cache-Aware Context Compaction (CCR), `Pensieve` Self-Pruning Memory, Opaque Cursor Spill Paging & VS Code Agent Harness Protocol*  
**Slide numbers match [`deck.md`](./deck.md) / [`exports/deck.pdf`](./exports/deck.pdf) (18 slides).**

---

**Slide 1 — Title Slide**

Hello everyone. I’m Sabith K Soopy, Founding Principal Engineer at StackGen.

Today I want to share a story about how the most expensive optimization in our production Go AI agent runtime was a feature we originally built to *save* tokens—and how understanding the physics of LLM Key-Value (KV) caches led us to redesign our context engineering around **Cache-Aware Context Compaction (`CCR`)**, **Opaque Cursor Spill Paging**, **`Pensieve` self-pruning memory**, and Microsoft’s **VS Code Agent Host Protocol (`AHP`)**.

---

**Slide 2 — The Tokenomics Trilemma of Long-Running Agents**

When an autonomous coding or SRE agent runs for twenty or thirty turns across forty-plus Model Context Protocol—MCP—tools, it hits a three-way systems wall.

First, **The Byte-0 KV-Cache Bust**: dynamically pruning `Request.Tools` mid-run or splicing recalled vector memories into the system prompt mutates the prompt prefix at byte zero and invalidates ninety-percent LLM KV-cache read discounts.
Second, **The Destructive Truncation Loop**: slicing a hundred-and-eighty-kilobyte JSON or diff payload at eight kilobytes and appending `"[omitted content not recoverable]"` blinds reasoning models to tail errors—triggering three to five retry calls that burn two-point-six times more tokens.
Third, **One-Shot Subagent Amnesia**: tearing down background subagents after Turn 0 forces follow-up questions to spawn a fresh agent that re-reads the entire codebase from scratch.

---

**Slide 3 — Trap 1: Why "Saving 3,000 Tool Tokens" Costs You 40,000 Cached Tokens**

Let’s look at the math of Trap 1.
In every modern LLM inference engine—whether you use Anthropic’s `cache_control`, OpenAI’s `prompt_cache_key`, or Gemini context caching—the prompt is serialized into a flat token sequence matched **strictly left-to-right**:
Block 1 is `Request.Tools` JSON. Block 2 is the System Prompt. Block 3 is the committed turn history from Turn 1 through Turn $N-1$. And the Tail is Turn $N$’s delta.

Now look at what happens on Turn 4 of an investigation where you have forty thousand tokens of prior conversation history and forty-two tools (~four thousand five hundred tokens).
If your runtime dynamically shrinks `Request.Tools` from forty-two tools down to fourteen tools to "save" three thousand tokens at the head of the prompt, **you mutate Block 1 at byte zero**. That invalidates the entire forty-thousand-token cached history behind it!
Instead of paying the ten-percent cached rate—four thousand four hundred fifty effective tokens—you pay for **forty-one thousand five hundred full-price uncached tokens** and force a 100% cold prefill. Shrinking the tool list mid-run cost **nine point three times more effective input tokens**!

---

**Slide 4 — Diagram: Naive Tool Shrink + Truncation vs. Byte-Stable KV Prefix + CCR**

On the top half, dynamic tool filtering and sliding-window transcript rewriting bust the KV cache on every turn. On the bottom half, keeping the prefix byte-stable and shaping large outputs once at birth keeps ninety percent of the prompt green and cached.

---

**Slide 5 — Four Rules for Byte-Stable KV-Cache Prefixes in Go**

To guarantee left-to-right prefix stability in our Go runtime (`trpc-agent-go`), we enforce four rules:
1. **Deterministic Lexicographical Tool & Schema Sorting (`internal/toolorder`):** In Go, iterating over a `map[string]tool.Tool` randomizes key order. We sort all tool declarations and JSON Schema property maps lexicographically before serialization.
2. **Three-Point Cache Breakpoints + `PromptCacheKey`:** We place explicit cache breakpoints at the final tool schema, the final static system block, and the latest committed turn boundary.
3. **Capability-Gated Tool Shrinking:** On cache-capable frontier models, we freeze `Request.Tools` for the entire session (registering companion tools upfront). We only run mid-turn tool shrinking on local non-caching models where raw context window size is the bottleneck.
4. **Ephemeral Tail Memory Injection (`<memory-context>`):** Never splice per-turn vector memory recall or `Current time` into the system prompt! We attach recalled memories as a non-persisted `EphemeralContextMessage` at the **tail** of the active turn, and strip it before committing the turn to history.

---

**Slide 6 — Instrumenting Silent Cache Busts: `PrefixDivergenceTotal`**

How do you catch a middleware that accidentally mutates a tool description or prior turn mid-session?
Before every model call, our `PrefixTracker` computes three SHA-256 hashes: `ToolsHash`, `SystemPromptHash`, and `PriorHistoryHash`.
If `ToolsHash` or `SystemPromptHash` changes between Turn $N-1$ and Turn $N$, or if `PriorHistoryHash` is not a strict byte extension of the previous turn’s history hash, we emit an OpenTelemetry counter `PrefixDivergenceTotal` tagged with the offending segment. You catch the cache bust in CI before it ever reaches production.

---

**Slide 7 — Trap 2: Why `"Omitted Content Not Recoverable"` Causes Retry Loops**

Once your prefix is byte-stable, the next enemy is oversized tool outputs—like a `345 KB` batched PromQL response or a `180 KB` Kubernetes pod dump.
We observed three ways naive runtimes mishandle large tool outputs:
- **Failure Mode A:** Slicing the string at 8 KB with `"[omitted content not recoverable]"` causes reasoning models to distrust the truncated view and loop three to five times with tweaked flags.
- **Failure Mode B:** Spilling the `345 KB` JSON to disk and letting the agent run regex `grep` for `"name": "cpu_usage"`. Because JSON is hierarchical, regex grep matches pod metadata headers while missing the actual `series[]` measurement arrays—causing the agent to declare every pod in the fleet **Unavailable**!
- **Failure Mode C:** Rewriting Turn 2’s large output on Turn 6 (sliding-window summarization)—which mutates Block 3 of the prefix and busts the KV cache for Turns 3, 4, and 5!

---

**Slide 8 — Diagram: The Spill Completeness Contract**

If a tool returns a partial preview without an explicit completeness contract and structured retrieval mechanism, the model treats truncated data as absent signal.

---

**Slide 9 — Solution A: Content-Addressed Compaction & Retrieval (`CCR`)**

Our solution is **Content-Addressed Compaction & Retrieval (`CCR`)**, based on one core principle: **Shape once at birth, store by SHA-256, and query without an LLM.**

When a tool output exceeds the eight-kilobyte inline budget:
1. Before the result ever enters the conversation transcript, our middleware hashes the full payload into an expirable LRU + disk artifact store under a content-addressed handle: `⟦ccr:<sha256>⟧`.
2. A deterministic, zero-LLM shaper (`JSON`, `Diff`, `Search`, `Code`, or `Log`, grapheme-safe via `rivo/uniseg`) generates a compact three-kilobyte structural summary plus the `⟦ccr:<sha256>⟧` handle. That shaped view is committed **once** to the turn history—so the conversation prefix never mutates on later turns!
3. Whenever the agent needs an exact nested value or log slice, it calls zero-LLM read-only tools—`tool_result_query` (using `tidwall/gjson` paths, regex, or UAX#29 BM25 ranking) or `tool_result_retrieve` (for exact line/byte ranges).

Across multi-turn debugging benchmarks, `CCR` cut total token consumption by **two point six times** and wall-clock time by **two point three times**.

---

**Slide 10 — Solution B: Opaque Cursor Paging for Spilled MCP Payloads**

Similarly, when an external MCP server spills a massive multi-query payload (`spill_id`), we enforce the **Opaque Cursor Paging Contract**:
- The originating tool marks `completeness: "truncated"` and includes `inventory.result_names[]` so the agent sees every named query in the batch.
- The agent recovers data by passing `spill_id` (and optionally `result_name`) to `search_spill` and following the server’s opaque `next_cursor` token until omitted—using regex grep strictly as a secondary probe inside a named result.

---

**Slide 11 — Diagram: Cursor-Paged Tool Output**

This completely eliminated the failure mode where agents grepped a JSON preview and hallucinated that healthy production clusters were down.

---

**Slide 12 — Solution C: `Pensieve` Self-Pruning Memory (`trpc-agent-go#2097`)**

What about long-horizon memory across turns and sessions?
Standard RAG dumps the top forty vector matches into context regardless of whether thirty-five of them are stale or failed attempts from yesterday.

We built **`Pensieve`** around four distinct memory lifetimes:
1. **Working Memory:** A task-scoped blackboard shared across `ReAcTree` nodes and wiped when the task ends.
2. **Episodic Memory:** Past task trajectories ranked by recency and importance—crucially separating **validated successes** from **Reflexion-summarized failures** so agents never copy a failed stack trace as a recipe.
3. **Cross-Session Notes:** Durable environment facts with PII redaction.
4. **Reusable Skills:** Distilled markdown procedures.

And in our upstream contribution **`trpc-group/trpc-agent-go#2097`**, we gave agents an explicit context self-pruning tool to fold completed investigation branches into compact checkpoints once a subgoal is resolved.

---

**Slide 13 — Diagram: The Four `Pensieve` Memory Lifetimes**

Giving each class of information its own lifetime and validation rule stops RAG from polluting the context window.

---

**Slide 14 — From Backend Runtime to Native VS Code Agent Harness (`AHP`)**

Finally, how do we expose this Go runtime inside the IDE where developers actually work?
We implemented Microsoft’s open JSON-RPC 2.0 **[Agent Host Protocol (`AHP`)](https://microsoft.github.io/agent-host-protocol/)** directly in Go over `stdio` and WebSocket (`/ahp?tkn=...`).

Speaking native AHP gives our Go binary:
- Versioned, replayable `root`, `session`, and `chat` channels with ring-buffer action replay on WebSocket reconnect.
- Producer-timed reasoning streams (`"Thought for 3.4s"`).
- Live child subagent chat streams (`ahp-chat:/<subagent-uuid>`), so clicking a subagent pill in VS Code opens the child’s real-time transcript.
- And a native bridge from VS Code’s inline confirmation card (`chat/toolCallConfirmed`) straight into our Go runtime’s 5-Tier AST / OPA human approval channel!

---

**Slide 15 — Diagram: Go VS Code Agent Harness Architecture**

Even better, we added a deterministic `--stub-expert` mode so `go test -race` verifies the entire AHP JSON-RPC handshake, streaming lifecycle, reconnect replay, and HITL confirmation in milliseconds in CI without live LLM API keys.

---

**Slide 16 — Closing the Subagent Loop: Typed Archetypes, Stateful `Idle` Reuse & Git Worktrees**

Inside the harness, three subagent primitives close our multi-agent efficiency loop:
1. **Typed Subagent Archetypes (`agent_type`):** Instead of letting the parent LLM hallucinate `tool_names[]` arrays or burn frontier reasoning models on `go test`, pre-validated archetypes (`explore`, `task`, `general-purpose`, `code-review`, `security-review`) enforce read-only ceilings and model routing automatically.
2. **Stateful `running → idle` Multi-Turn Subagents:** When a background subagent finishes Turn 0, it transitions to **`idle`** instead of terminating—retaining its session transcript and **warm KV cache**! When the parent has a follow-up question, it wakes the child with `write_agent(agent_id, msg)` and reads only Turn 1’s delta via `read_agent(agent_id, since_turn=1)`.
3. **Git Worktree Isolation (`.worktrees/<agent-id>`):** Each mutating subagent works in an isolated Git worktree so parallel coding agents never corrupt each other’s files.

---

**Slide 17 — Five Context-Engineering Takeaways for Agent Builders**

To recap our five takeaways:
1. Keep `Request.Tools` and system prompts byte-stable on caching providers—shrinking tools mid-run can cost `9.3×` more effective input tokens.
2. Inject per-turn memory recall ephemerally at the turn tail (`<memory-context>`) and strip it before saving history.
3. Shape oversized tool outputs once at birth into content-addressed `⟦ccr:<sha256>⟧` handles with zero-LLM `tidwall/gjson` and BM25 query tools (`2.6×` token reduction).
4. Separate memory lifetimes (`Pensieve`) and let agents self-prune completed branches (`trpc-agent-go#2097`).
5. Transition finished subagents to `idle` so follow-up turns reuse their warm KV cache over the VS Code Agent Host Protocol (`AHP`).

---

**Slide 18 — Thank You & Open-Source Links**

All of our architecture deep dives and upstream pull requests in `trpc-group/trpc-agent-go`, `mark3labs/mcp-go`, and `microsoft/vscode` are linked at `productionnotes.dev`. Thank you, and I’d love to take your questions!
