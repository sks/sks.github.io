---
layout: page
title: "AI Agent Runtime Reading List: Architecture, Debugging and Go"
permalink: /topics/ai-agent-runtime/
description: "A reading map for AI agent runtimes: definitions, Go architecture, debugging, evaluation, observability, and production testing guides."
hub: ai-agent-runtime
faqs:
  - question: "What is an AI agent runtime?"
    answer: "The long-running loop that plans, calls tools, manages context, and returns a result. It is the execution engine — not the multi-tenant control plane, policy catalog, or chat UI around it."
  - question: "How is an agent runtime different from a GenAI platform?"
    answer: "A runtime owns one agent's turn-taking and tool use. A platform adds tenancy, policy, durable workflows, budgets, and IaC-configured agents for many teams. We keep the Go runtime embeddable and put enterprise concerns in Aiden."
  - question: "What should you look for in a production agent runtime?"
    answer: "Bounded tool loops, observable sessions, mid-run steerability, memory that does not blow the context budget, and clear failure modes when tools or models misbehave — not just a prompt wrapper."
  - question: "Why build an AI agent runtime in Go?"
    answer: "Concurrency, single-binary deployment, and typed middleware for tools and gates. Python still wins for research notebooks; Go wins for long-running production runtimes."
---

An **AI agent runtime** runs an agent’s plan, tool calls, context, and completion or failure. Use this reading map to move from that definition to architecture, debugging, evaluation, and production operations. Each guide below answers a different question; start with the decision you need to make rather than reading chronologically.

**Start here if you only have five minutes:** [What Is an AI Agent Runtime?](/blog/what-is-an-ai-agent-runtime/) → [Go vs Python](/blog/why-go/) → [Testing pyramid](/blog/ai-agent-testing-pyramid/).

**Fast path:** [Go agent runtime starter pack](/start/go-runtime/) (five posts).

These posts separate the **runtime** from the **platform**, and explain what broke when we treated them as the same thing.

Part of the series [Building an Enterprise AI Agent Platform in Go](/series/enterprise-ai-agents-go/).

## Start here

| Post | What you'll learn |
| ------ | ------------------- |
| [What Is an AI Agent Runtime?](/blog/what-is-an-ai-agent-runtime/) | Plain definition, what it is not, and production failure modes |
| [AI Agent Runtime vs Platform — Why We Split Them](/blog/aiden-platform/) | Why the Go loop stays embeddable and Aiden owns tenancy |
| [Go vs Python for AI Agents — Why We Chose Go](/blog/why-go/) | Language choice for a production agent runtime |
| [Go Platform Architecture at Speed](/blog/anatomy-of-a-platform/) | Growing the codebase without drowning |
| [Claim-Aware Evidence Packing](/blog/claim-aware-evidence-packing/) | Verifier bags that match answer claims; fail open when evidence was cut |
| [AI Agent Runtime: What to Measure Before You Buy](/blog/ai-agent-runtime-what-to-measure-before-you-buy/) | Buyer checklist with multi-model triage receipts |
| [Best Way to Debug a Multi-Step AI Agent](/blog/best-way-to-debug-multi-step-ai-agent/) | Golden prompt → one zip → host gates before prompt edits |
| [Chat Completions vs Responses](/blog/chat-completions-vs-responses-api/) | Two OpenAI APIs vs reasoning models; how to tell them apart in a debug export |
| [Reasoning Effort Is Not a Free Upgrade](/blog/reasoning-effort-is-not-a-free-upgrade/) | Where to spend thinking time on tool-heavy digs |
| [AI Agent Evaluation: Why the Grader Must Be Separate](/blog/ai-agent-evaluation-separate-grader/) | Separate agent and judge models; prompt as public interface |
| [The AI Agent Testing Pyramid](/blog/ai-agent-testing-pyramid/) | Fast bounds, fact contracts, few live trials; opt-in CI |
| [Deterministic Checks vs LLM-as-a-Judge](/blog/deterministic-checks-vs-llm-judge/) | Code for facts; judge for tone; no planted tool scripts |
| [How to Test AI Agent Loops Without Overfitting](/blog/test-ai-agent-loops-with-evidence/) | Evidence and failure limits over tool-name bans |
| [Multi-Agent Handoff Testing](/blog/multi-agent-handoff-testing-context-loss/) | Brief as contract; catch context loss at the seam |
| [AI Agent Evals in CI/CD](/blog/ai-agent-evals-cicd-flakes/) | Best-attempt gates, missing-task fails, trial id = trace id |
| [Supervised E2E Learning Loop](/blog/supervised-e2e-learning-loop/) | Automation proposes; humans merge, deploy, and re-assert |
| [Two E2E Feedback Loops](/blog/supervised-e2e-learning-loop/#two-loops-coverage-and-failures) | Coverage gaps vs failure fixes as separate cadences |
| [When Is an E2E Finding Closed?](/blog/supervised-e2e-learning-loop/#when-is-a-finding-closed) | Evidence planes and closure checklist, not PR count |
| [E2E Learning Loop Blind Spots](/blog/supervised-e2e-learning-loop/#eight-blind-spots-that-keep-the-loop-open) | Skip-as-success, top-N absence, merge without deploy |
| [Cache-Aware Context Compaction: Keeping KV-Cache Prefixes Byte-Stable with CCR Handles](/blog/cache-aware-context-compaction-kv-cache-ccr/) | Why dynamic tool shrinking busts KV caches, and how content-addressed `⟦ccr:sha256⟧` handles + `tidwall/gjson` shapers cut tokens `2.6×` |
| [Why Regex Guardrails Fail: AST-Based Shell Severity (mvdan/sh) & 5-Tier Tool Approvals in Go](/blog/ast-shell-severity-five-tier-tool-approvals-go/) | Walking POSIX/Bash syntax trees in Go, `TurnOrigin` webhook escalation, rolling action budgets, and forced one-time HITL |
| [Building a Native VS Code Agent Harness in Go: Agent Host Protocol (AHP) & Stateful Subagents](/blog/vscode-agent-harness-protocol-go-subagents/) | Microsoft's JSON-RPC 2.0 AHP wire protocol, typed subagent archetypes (`explore`, `task`), `running → idle` follow-ups, and Git worktree isolation |
| [Why Coding Harnesses Stopped Building 'Multi-Agent by Default': 15× Tax & Reason → Probe → Delegate](/blog/why-coding-agents-stopped-multi-agent-by-default/) | 10-harness teardown (Claude Code, Codex CLI, Cursor, Cognition, MAST), 6 subagent failure modes, `-46.9%` filesystem offload, and the 4-way routing matrix |
| [Engineering Plan Mode & Prefix-Cached Fork Subagents in Go: PlanModeGuard & ContextFork](/blog/plan-mode-guard-context-fork-subagents-go/) | Deterministic `PlanModeGuard` (`mvdan/sh` AST + `.aiden/plans/` + context wipe on approve), byte-identical `ContextFork` (~90% KV cache), child output sanitization, and worktrees |

## Related on this site

- [Go AI agents](/topics/go-ai-agents/) — language and architecture
- [AI agent workflows](/topics/ai-agent-workflows/) — multi-stage bring-up and verification
- [AI agents for SRE](/topics/ai-agents-sre/) — triage, RCA, and on-call use
- [Multi-step agent debugging checklist](/checklists/agent-debug/) — a reusable trace-review worksheet

{% include subscribe.html %}
