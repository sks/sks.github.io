---
layout: post
title: "Building a Native VS Code Agent Harness in Go: Agent Host Protocol (AHP), Typed Subagent Archetypes, and Stateful Idle Follow-Ups"
date: 2026-11-24 09:00:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 89
mermaid: true
description: "How we turned our Go agent runtime (built on trpc-agent-go) into a native VS Code agent harness using Microsoft's JSON-RPC 2.0 Agent Host Protocol (AHP), replaced free-form subagent spawning with typed archetypes, and added stateful running-to-idle multi-turn subagents with Git worktree isolation."
image: /assets/images/diagrams/go-agents/ahp-vscode-harness-stateful-subagents.svg
tags: [ai-agents, go, vscode, runtime, multi-agent, reactree, trpc-agent-go, architecture]
permalink: /blog/vscode-agent-harness-protocol-go-subagents/
faqs:
  - question: "What is the Agent Host Protocol (AHP) in VS Code?"
    answer: "The Agent Host Protocol (AHP, microsoft.github.io/agent-host-protocol/) is an open JSON-RPC 2.0 wire protocol over stdio or WebSocket that VS Code's Agent Host uses to drive external agent harnesses (such as GitHub Copilot, Claude Code, Codex, or a custom enterprise Go runtime). It models root, session, chat, and terminal channels with action replay on reconnect, producer-timed reasoning streams, and native human-in-the-loop tool confirmations."
  - question: "What is the difference between an AI agent library, an agent runtime, and an agent harness?"
    answer: "An agent library gives you prompt wrappers and model adapters. An agent runtime executes the core reasoning, tool-call, retry, and policy loop. An agent harness wraps that runtime in the workspace execution environment an engineer or IDE actually interacts with: bidirectional wire protocols (AHP/ACP), async shell session management, stateful subagent lifecycle management, session SQLite Todo DAGs, Git worktree isolation, and completion verification gates."
  - question: "Why should subagent spawning use typed archetypes (agent_type) instead of passing tool_names and model flags?"
    answer: "When a parent planner LLM must manually pass an array of 25 tool_names and pick a model flag on every create_agent call, it frequently hallucinates non-existent tool names, forgets companion tools, or burns frontier reasoning models on simple grep/test tasks. Defining typed archetypes (explore, task, general-purpose, code-review, security-review, plus custom .agents/*.md profiles) binds each archetype to a pre-validated tool surface, enforces read-only isolation where required, and automatically routes explore/task to fast lightweight models."
  - question: "Why keep completed background subagents in an 'idle' state instead of terminating them?"
    answer: "In a one-shot subagent design, a child agent tears down its session as soon as Turn 0 finishes. If the parent planner needs a follow-up question answered about the same files, it must spawn a brand-new subagent that re-reads the entire codebase from scratch. Transitioning finished subagents to an 'idle' state retains their session transcript and KV cache so the parent can wake them via write_agent(agent_id, message) for Turn 1 and read only the delta via read_agent(agent_id, since_turn=1)."
  - question: "How do you prevent parallel coding subagents from corrupting each other's edits in the same repository?"
    answer: "Provision an isolated Git worktree (.worktrees/<agent-id>) via 'git worktree add' whenever create_agent runs a mutating subagent with worktree: true. Each child agent's file and shell tools bind to its isolated worktree directory, and changes are reviewed or merged back into the parent branch only after verification passes."
---

There is a sharp line between an **AI agent runtime** that passes backend unit tests and an **agent harness** that engineers trust inside their editor for eight hours a day.

In the early chapters of [this series](/series/enterprise-ai-agents-go/), we built the runtime core in Go: a [ReAcTree hierarchical execution engine](/blog/what-is-reactree/), [Pensieve working memory](/blog/pensieve-memory/), [loop detection and salvage](/blog/ai-agent-loop-detection-salvage/), and [OPA tool authorization](/blog/authorize-ai-agent-tool-calls-opa/). That runtime worked well behind Slack bots, webhooks, and CLI one-liners.

When we wired the **Aiden Go agent runtime** (built on [`trpc-agent-go`](https://github.com/trpc-group/trpc-agent-go)) directly into **VS Code's native Agent Host** and compared its multi-agent ergonomics against the **Copilot SDK & Agent Harness Architecture**, five production gaps stood out immediately:

1. **No native IDE wire protocol:** Custom web views and bespoke WebSocket payloads cannot participate in VS Code's native chat panel, reasoning timers, subagent thread tree, or inline tool-confirmation cards.
2. **Untyped subagent spawning:** Our parent LLM had to specify `tool_names: [...]` and model flags on every `create_agent` call—leading to tool-name hallucinations and expensive reasoning models running `go test`.
3. **Amnesiac one-shot subagents:** Background subagents terminated their session the moment Turn 0 finished. Asking a follow-up question meant spawning a fresh subagent that re-read the same 15 files from zero.
4. **A rigid split between `Plan` mode and `Simple` mode:** Planners couldn't run a single `grep` without spawning a child agent; simple workers couldn't delegate a parallel test sweep.
5. **Workspace collisions on parallel edits:** Two background coding subagents editing the same repository stepped on each other's uncommitted working tree.

Here is how we closed all five gaps in Go—starting with a clean implementation of Microsoft's **[Agent Host Protocol (`AHP`)](https://microsoft.github.io/agent-host-protocol/)** (`pkg/ahp`) and culminating in **typed subagent archetypes**, **stateful `running → idle` multi-turn subagents**, **per-session SQLite Todo DAGs**, and **Git worktree isolation**.

**Key takeaways**

- **Speak the editor's native wire protocol.** Implementing the JSON-RPC 2.0 Agent Host Protocol (`AHP`) over `stdio` and WebSocket (`/ahp?tkn=...`) lets VS Code connect directly to a Go binary (`aiden-harness ahp`) with version negotiation, reconnect action replay, live subagent child chats, and native HITL approval cards.
- **Test the wire protocol deterministically without LLM keys.** A `--stub-expert` mode lets `go test -race` verify the entire JSON-RPC handshake, streaming turn lifecycle, cancellation, reconnect replay, and HITL confirmation in milliseconds in CI.
- **Replace free-form `tool_names` with typed Subagent Archetypes (`agent_type`).** Pre-validated archetypes (`explore`, `task`, `general-purpose`, `code-review`, `security-review`) enforce read-only tool surfaces and route lightweight vs. frontier models automatically.
- **Keep subagents alive in an `idle` state for multi-turn follow-ups.** Retaining the child's `session.Service` after Turn 0 lets the parent wake it with `write_agent` and fetch only new turns with `read_agent(since_turn=1)`.
{: .key-takeaways}

---

![Architecture of the Go VS Code Agent Harness implementing AHP JSON-RPC 2.0, ExecutionModeHybrid, Typed Subagent Archetypes, and Stateful Idle Lifecycles](/assets/images/diagrams/go-agents/ahp-vscode-harness-stateful-subagents.svg)

---

## 1. Implementing the Agent Host Protocol (`AHP`) in Go (`pkg/ahp`)

VS Code's Agent Host uses an open JSON-RPC 2.0 specification—the **[Agent Host Protocol (`AHP`)](https://microsoft.github.io/agent-host-protocol/)**—to communicate with agent harnesses like Copilot, Claude, and Codex. Instead of maintaining a custom VS Code extension UI, any binary that speaks AHP over `stdio` or WebSocket can mount directly into VS Code via two settings:

```json
{
  "chat.agentHost.enabled": true,
  "chat.remoteAgentHosts": [
    {
      "name": "aiden-go-harness",
      "address": "ws://127.0.0.1:18080/ahp?tkn=local-dev-secret"
    }
  ]
}
```

### The Channel & Action Multiplexing Model

Unlike request/response REST APIs, AHP organizes state around **versioned, replayable channels**:

1. **Root & Session Control (`initialize`, `createSession`, `listSessions`, `subscribe`, `reconnect`):**
   - When VS Code connects (passing `Authorization: Bearer`, `X-Secret-Key`, or the `?tkn=` query parameter VS Code uses on WebSocket dials), it offers its supported protocol versions (`["1.2.0", "1.0.0", "0.10.0", "0.9.0"]`). Our server negotiates `1.2.0` (or returns JSON-RPC `-32005` on unsupported versions).
   - Every state change on a subscribed channel (`session` or `chat`) is emitted as a monotonic sequenced action. If the WebSocket drops and VS Code calls `reconnect` with its last seen sequence number, `pkg/ahp` replays the exact missed actions from its ring buffer.
2. **Translating Internal `AG-UI` Events into AHP Actions:**
   - Inside our Go runtime, agents emit typed `AG-UI` stream events. The `pkg/ahp` adapter translates those events on the fly into AHP `dispatchAction` frames:
     - Streaming markdown deltas,
     - Reasoning blocks with **producer-measured elapsed timing** (so VS Code renders *"Thought for 3.4s"* accurately),
     - Tool call lifecycle transitions (`running` → `completed` / `error`), and
     - Live child subagent chat streams (`ahp-chat:/<subagent-uuid>`), so clicking a subagent pill in VS Code opens the child's real-time streaming transcript rather than a static placeholder.
3. **Bridging Native HITL Tool Approvals (`chat/toolCallConfirmed`):**
   - When our [5-Tier AST Severity Gate](/blog/ast-shell-severity-five-tier-tool-approvals-go/) pauses a tool call for human approval, the runtime emits a `ToolApprovalRequestMsg`.
   - `pkg/ahp` maps that pause directly to AHP's `pending-confirmation` tool state and raises `session/inputNeededSet` on the session channel.
   - When the engineer clicks **Allow** or **Deny** in VS Code, the client dispatches `chat/toolCallConfirmed`, which resolves the real in-process `hitl.ApprovalStore` channel and unblocks (or aborts) the waiting Go goroutine.

```mermaid
sequenceDiagram
    participant VSC as VS Code Agent Host
    participant AHP as Go AHP Server (pkg/ahp)
    participant EXP as Go Runtime (ReAcTree)
    participant HITL as hitl.ApprovalStore

    VSC->>AHP: initialize(versions: ["1.2.0", "1.0.0"])
    AHP-->>VSC: result(version: "1.2.0", serverInfo: "aiden-runtime")
    VSC->>AHP: createSession + subscribe(ahp-chat:/root)
    VSC->>AHP: dispatchAction(chat/turnStarted, prompt)
    AHP->>EXP: StartTurn(ctx, prompt)
    EXP-->>AHP: AG-UI ReasoningDelta + ToolCallStart
    AHP-->>VSC: action(reasoning timing + tool running)
    EXP->>HITL: RequestApproval(SeverityHigh tool)
    HITL-->>AHP: ToolApprovalRequestMsg
    AHP-->>VSC: action(pending-confirmation + session/inputNeededSet)
    VSC->>AHP: dispatchAction(chat/toolCallConfirmed, approved=true)
    AHP->>HITL: Resolve(callID, Approved)
    HITL-->>EXP: Unblock tool execution
    EXP-->>AHP: ToolResult + Final Markdown + TurnComplete
    AHP-->>VSC: action(chat/turnCompleted)
```

---

## 2. Typed Subagent Archetypes: Stop Letting the Planner Hallucinate `tool_names`

In our first generation of [single-agent vs. multi-agent planner trees](/blog/single-agent-vs-multi-agent/), `create_agent` exposed a raw signature to the parent LLM:

```json
{
  "name": "auth-scanner",
  "goal": "Find where OIDC tokens are validated",
  "tool_names": ["grep_files", "read_file", "find_symbol"],
  "model_tier": "reasoning"
}
```

In production traces, asking the parent LLM to construct `tool_names` and `model_tier` on every delegation caused three recurring defects:
- **Tool-name hallucinations:** The parent guessed `"grep_files"` when the registered tool was `"grep"`, causing the child agent to boot without search capability.
- **Accidental write leakage:** The parent passed `"run_shell"` to a read-only exploration subagent.
- **Model tier waste:** The parent defaulted to `"reasoning"` (our most expensive frontier model) for a subagent whose only job was running `golangci-lint` and reporting the exit code.

Adopting the Copilot harness pattern, we added **`agent_type` archetypes** (`pkg/reactree/agent_archetypes.go`) plus custom `.agents/*.md` frontmatter profiles:

| Archetype (`agent_type`) | Enforced Tool Surface | Automatic Model Routing | Default Isolation & Purpose |
|---|---|---|---|
| **`explore`** | Read-only search/view (`grep`, `glob`, `view`, code intelligence) | Fast / lightweight model | Parallel read-only codebase research in a separate context window |
| **`task`** | `bash`, test, build, and lint runners | Fast / lightweight model | Runs verbose builds/tests; returns a concise pass summary or full failure output so build logs never pollute the parent's KV cache |
| **`general-purpose`** | Full read + write + shell + MCP surface | High-capability frontier model | Self-contained multi-file implementation or debugging (supports `worktree: true`) |
| **`code-review`** | Read-only `git diff`, `view`, `grep` | High-capability frontier model | High-confidence bug and logic review over staged/branch diffs |
| **`security-review`** | Read-only security audit & entitlement tools | High-capability frontier model | Exploitable vulnerability and trust-boundary audit |

When `agent_type` is specified, `tool_names` becomes optional and defaults to the archetype's pre-validated registry slice, while read-only archetypes hard-filter any mutating tool even if a custom prompt asks for one.

---

## 3. Stateful `running → idle` Subagents: `read_agent` and `write_agent`

The second multi-agent tax we found in our [multi-agent handoff traces](/blog/multi-agent-handoff-testing-context-loss/) was **context destruction on child completion**.

Previously, when a background `explore` subagent finished Turn 0, its runner closed and garbage-collected its `session.Service`. Ten seconds later, when the parent planner realized it needed to check one extra struct in the package the child had just explored, it had to spawn a brand-new subagent that started cold.

We evolved `backgroundRegistry` (`pkg/reactree/background_registry.go`) from a one-shot process table into a **stateful multi-turn state machine**:

$$\texttt{running (Turn 0)} \;\xrightarrow{\text{turn completes}}\; \texttt{idle (session + KV retained)} \;\xrightarrow{\texttt{write\_agent(agent\_id, msg)}}\; \texttt{running (Turn 1)}$$

1. **Retained Child Sessions (`[]SubAgentTurnRecord`):** When a subagent finishes its turn, it transitions to `idle` rather than `completed`, retaining its `sessionID`, `session.Service`, and per-turn transcript slices, and emits an automatic completion notification to the parent.
2. **Incremental Reads (`read_agent`):** The parent calls `read_agent(agent_id="auth-explorer", since_turn=1, wait=true)`. Using `since_turn` returns only the new turn's response without re-dumping Turn 0 into the parent's context window.
3. **Targeted or Scoped Follow-Ups (`write_agent`):**
   - If the target subagent is `idle`, `write_agent` wakes it and starts Turn $N+1$ with its full prior file-read history still warm in the LLM's KV cache.
   - If the target subagent is currently `running`, `write_agent` steers its active loop at the next safe tool boundary via `EnqueueUserMessage` ([mid-run steering](/blog/steer-ai-agents-mid-run/)).
   - Supporting `agent_id` (single), `agent_ids` (explicit batch), and `scope: "siblings" | "children"` allows broadcast coordination across a subagent tree.

---

## 4. `ExecutionModeHybrid`, Session SQLite Todo DAGs, and `/fleet`

Earlier we benchmarked [Simple mode vs. Plan mode](/blog/simple-vs-plan-when-to-use-which/) and [Hybrid Plan where a smart planner delegates digs](/blog/hybrid-plan-smart-planner-generate-digs/). In practice, forcing an orchestrator to choose before Turn 1 between *"never call a direct tool"* (`Plan`) and *"never spawn a subagent"* (`Simple`) created friction on medium-sized engineering tasks.

We unified them into **`ExecutionModeHybrid`** paired with a **per-session operational SQLite database** (`pkg/tools/sqltool/session_sql.go`):

- **The 5-Call Direct Rule:** If a trace is contiguous and takes five or fewer direct tool calls (`grep` → `view` → `edit` → `go test`), the root agent executes it directly with zero subagent orchestration tax.
- **Session SQLite `todos` and `todo_deps` DAG:** Every session gets an isolated SQLite database pre-seeded with `todos` (`id`, `title`, `description`, `status: pending|in_progress|done|blocked`) and `todo_deps` (`todo_id`, `depends_on`). Instead of tracking work in fragile markdown checkboxes that drift during long sessions, both the agent and our Go `FleetScheduler` query ready workstreams directly with SQL:

```sql
SELECT t.id, t.title, t.description
FROM todos t
WHERE t.status = 'pending'
  AND NOT EXISTS (
    SELECT 1 FROM todo_deps td
    JOIN todos dep ON td.depends_on = dep.id
    WHERE td.todo_id = t.id AND dep.status != 'done'
  );
```

- **Parallel `/fleet` Fan-Out + Git Worktree Isolation (`worktree: true`):** When `exit_plan_mode` is approved for parallel execution, `FleetScheduler` reads every unblocked todo from SQLite and fans them out across background `general-purpose` subagents. When multiple subagents need to edit code concurrently, `pkg/reactree/worktree_isolation.go` provisions `.worktrees/<agent-id>` via `git worktree add`, binding each child's file and shell tools to its own isolated working tree until its tests pass and the changeset is merged.

---

## 5. Async Shell Sessions (`initial_wait` Auto-Backgrounding) and Verified `task_complete`

To round out the harness, we closed two daily ergonomics paper cuts:

1. **Shell Commands That Don't Hang the Turn (`pkg/tools/unix/shell_manager.go`):** A single blocking `run_shell` tool forces an awful choice on long builds or dev servers: either set a short timeout and kill valid builds, or block the agent for 10 minutes with zero output. Our upgraded `bash` manager tracks every process by `shellId` (streamed live to `ahp-terminal:/<shellId>` in VS Code), supports `initial_wait` (wait synchronously for $N$ seconds; if still running, automatically move to the background and notify on completion), `mode: "async"`, and `detach: true` for long-lived preview servers—paired with `read_bash`, `stop_bash`, and `list_bash`.
2. **Verified `task_complete` Gate (`pkg/tools/artifacts/task_complete.go`):** As we argued in [Is the Task Actually Done?](/blog/is-the-task-actually-done/), an agent should not be allowed to end its turn simply by printing *"I have completed the changes."* Calling `task_complete` runs a deterministic check against the session state: it rejects completion if any current-request row in SQLite `todos` is still `pending` or `in_progress`, if a background subagent is still `running`, or if a required verification gate has not recorded a passing receipt.

---

## When Not to Use This Architecture

- **Headless single-purpose batch workers:** If your agent runs inside a nocturnal cron job that classifies 500 billing rows and writes to Postgres, you don't need an AHP JSON-RPC server, interactive `exit_plan_mode`, or Git worktrees.
- **Single-file edits:** Spawning a `general-purpose` subagent in an isolated Git worktree to change 10 lines in one file pays a worktree checkout and cold-start tax for zero parallelism benefit. Keep the `<= 5` direct-call rule enforced in `ExecutionModeHybrid`.
