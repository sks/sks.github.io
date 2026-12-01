# Speaker Notes & Multi-Conference CFP Package — Talk E: Context Engineering, CCR, `Pensieve`, MCP Spills & VS Code AHP in Go

- **Canonical Talk Directory:** [`talks/go-agent-context-engineering-ccr-mcp-2027/`](/Users/sabithks/src/github.com/sks/sks.github.io/talks/go-agent-context-engineering-ccr-mcp-2027)
- **Open-Source Upstream Ties:**
  - `trpc-group/trpc-agent-go` (16+ merged PRs + open PR `#2097` *Pensieve context self-pruning* + `#2128` *GORM memory service* + `#2616` *Langfuse `cost_details`*)
  - `mark3labs/mcp-go` (Merged PR `#109` preserving JSON Schema numeric constraints; peer review `#168`)
  - `docker/mcp-registry` (Merged PR `#227`)
  - `microsoft/vscode` (Open PR `#350256` preserving Gemini `thought_signature` in BYOK agent flows)
- **Target Open Conference CFPs (Sorted by Deadline):**
  1. **Dec 14, 2026:** **Visual Studio Live! & AI Live! 2027** (Microsoft HQ, Redmond, WA) — [sessionize.com/VSLAILMSHQ27](https://sessionize.com/VSLAILMSHQ27/)
  2. **Dec 18, 2026:** **Arc of AI 2027** (Austin, TX) — [arcofai.com/cfp](https://www.arcofai.com/cfp)
  3. **Dec 21, 2026:** **AI & Copilot Summit 2027** (Online) — [sessionize.com/ai-copilot-summit-01-02-juni-2027](https://sessionize.com/ai-copilot-summit-01-02-juni-2027)
  4. **Jan 4, 2027:** **AI Context New York 2027** (New York, NY) — [sessionize.com/ai-context-ny-co](https://sessionize.com/ai-context-ny-co/)
  5. **Jan 18, 2027:** **AGNTCon + MCPCon North America 2027** (San Francisco, CA) — [sessionize.com/agntcon-mcpcon-north-america-2027](https://sessionize.com/agntcon-mcpcon-north-america-2027/)

---

## 1. Ready-to-Paste CFP Submissions Tailored by Conference Track

### Variant A — Context Engineering, Prompt Caching & Memory Track (`AI Context New York 2027`, `Arc of AI 2027`)
* **Title:** *Context Engineering for Long-Running Go AI Agents: Cache-Aware Context Compaction (CCR), `Pensieve` Self-Pruning Memory, and Opaque Cursor Spill Paging*
* **Abstract (Copy-Paste):**
  > Long-running autonomous coding and SRE agents face a brutal tokenomics trilemma: (1) multi-megabyte Model Context Protocol (MCP) tool outputs (such as log dumps, unified diffs, or Prometheus queries) blow up the context window, (2) dynamic mid-turn tool filtering and system-prompt memory injection mutate the prompt prefix at byte 0 and destroy 90% LLM KV-cache hit discounts (costing up to 9.3× more effective input tokens), and (3) destructive truncation with `"[omitted content not recoverable]"` causes reasoning models to enter 3–5× retry loops or mistake truncated data for absent signal.
  >
  > Drawing on our production Go agent runtime and our 16+ merged upstream pull requests in `trpc-group/trpc-agent-go`, we present three systems-engineering patterns that cut agent token burn by 2.6× and wall-clock latency by 2.3×: (1) Byte-Stable KV-Cache Prefixes with `PrefixDivergenceTotal` hash telemetry and ephemeral tail memory injection (`<memory-context>`); (2) Content-Addressed Compaction & Retrieval (`CCR`), which shapes oversized tool outputs once at birth into `⟦ccr:<sha256>⟧` handles queried on demand via zero-LLM `tidwall/gjson` and UAX#29 BM25 tools; and (3) `Pensieve` four-tier memory with agent-driven context self-pruning (`trpc-agent-go#2097`).

### Variant B — VS Code, Copilot & IDE Agent Harness Track (`Visual Studio Live! & AI Live! 2027` at Microsoft HQ, `AI & Copilot Summit 2027`)
* **Title:** *Building a Native VS Code Agent Harness in Go: Agent Host Protocol (AHP), Typed Subagent Archetypes, and Cache-Aware Context Compaction (CCR)*
* **Abstract (Copy-Paste):**
  > There is a sharp architectural divide between an AI agent library that passes backend unit tests and an agent harness that developers trust inside VS Code for eight hours a day. When we wired our production Go agent runtime (`trpc-agent-go`) directly into VS Code's native Agent Host, we had to solve five systems challenges: bidirectional IDE wire multiplexing, untyped subagent tool hallucinations, one-shot subagent amnesia, mid-turn KV-cache invalidation, and parallel workspace edit collisions.
  >
  > In this session, we walk through implementing Microsoft's JSON-RPC 2.0 Agent Host Protocol (AHP) in Go over `stdio` and WebSocket—supporting version negotiation, ring-buffer action replay on reconnect, producer-timed reasoning streams, live child subagent chat streams (`ahp-chat:/<uuid>`), and native human-in-the-loop tool confirmations (`chat/toolCallConfirmed`) tested deterministically in CI via `--stub-expert`. We then show how typed subagent archetypes (`explore`, `task`, `general-purpose`, `code-review`), stateful `running → idle` multi-turn subagents (`write_agent` / `read_agent`), Git worktree isolation, and Content-Addressed Compaction & Retrieval (`⟦ccr:sha256⟧`) cut multi-turn token usage by 2.6×.

### Variant C — Model Context Protocol (MCP) & Agent Runtimes Track (`AGNTCon + MCPCon North America 2027`, `Conf42 Golang 2027`)
* **Title:** *Production MCP Runtimes in Go: Surviving 40+ Tool Schemas and 300 KB Payloads Without Busting the KV Cache or Truncating Signal*
* **Abstract (Copy-Paste):**
  > Exposing 40+ Model Context Protocol (MCP) tools to an autonomous agent creates two immediate production bottlenecks: dynamically pruning `Request.Tools` mid-session invalidates the LLM's left-to-right attention KV cache at byte 0, while returning truncated previews of 300+ KB MCP tool responses causes agents to grep metadata headers and falsely report healthy services as "Unavailable."
  >
  > Backed by our upstream contributions to `mark3labs/mcp-go` (`#109`), `docker/mcp-registry` (`#227`), and `trpc-group/trpc-agent-go` (16+ merged PRs), we present a production Go MCP runtime architecture. We cover canonical lexicographical tool-schema serialization (`internal/toolorder`), capability-gated tool surface freezing, the Opaque Cursor Paging contract for spilled MCP payloads (`spill_id` + `result_names[]` + `next_cursor`), and Content-Addressed Compaction & Retrieval (`⟦ccr:sha256⟧`) using deterministic zero-LLM shapers and `tidwall/gjson` / BM25 retrieval tools.

---

## 2. Block Timing Breakdown (Adaptable to 20-Min, 30-Min, and 45-Min Slots)

| Slides | Section | 20-Min Slot | 30-Min Slot | 45-Min Slot |
| :---: | :--- | :---: | :---: | :---: |
| **1–2** | Hook: The Tokenomics Trilemma of Long-Running Agents | `02:00` | `03:00` | `04:30` |
| **3–6** | Trap 1: Left-to-Right KV-Cache Math (`9.3×` Bust), 4 Prefix Rules & `PrefixDivergenceTotal` | `04:30` | `07:00` | `10:30` |
| **7–11** | Trap 2: Oversized MCP Outputs, Content-Addressed Compaction (`CCR`) & Opaque Cursor Paging | `05:00` | `07:30` | `11:30` |
| **12–13** | Solution C: `Pensieve` 4-Tier Memory & Context Self-Pruning (`trpc-agent-go#2097`) | `02:15` | `03:30` | `05:30` |
| **14–16** | Native VS Code Agent Harness in Go (`AHP` JSON-RPC 2.0, Typed Archetypes, Stateful `Idle` Subagents) | `03:15` | `05:00` | `08:00` |
| **17–18** | 5 Context-Engineering Takeaways & Open-Source Links | `01:30` | `02:00` | `03:00` |
| **Total** | **Spoken Presentation + Q&A Buffer** | **`18:30` (+1.5m)** | **`28:00` (+2m)** | **`43:00` (+2m)** |
