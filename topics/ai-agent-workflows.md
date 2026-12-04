---
layout: page
title: AI Agent Workflows
permalink: /topics/ai-agent-workflows/
description: "Debug and verify multi-stage AI agent workflows: stage bring-up, evidence gates, evals, and a supervised E2E learning loop that grows coverage."
hub: ai-agent-workflows
faqs:
  - question: "What are AI agent workflows?"
    answer: "Multi-stage pipelines where each stage depends on the last — ingest, investigate, verify, notify — run by agents with tools and gates, not a single chat turn."
  - question: "What is an AI agent workflow vs a single agent turn?"
    answer: "A turn is one plan→tool→answer loop. A workflow chains stages with durable state, skip/loop conditions, and verification so a broken middle cannot hide behind a fluent ending."
  - question: "How do you debug a multi-stage AI agent workflow?"
    answer: "Bring up one stage at a time against a golden gate — like hardware board bring-up. Green each stage repeatedly before adding the next. Score committed tool calls, not raw transcripts."
  - question: "What is evidence-gated agent orchestration?"
    answer: "Wrap frontier models in a fixed DAG with structural evals, state merging, and token-aware tool loops. Let Go own pass/fail; let the model narrate only after evidence is committed."
  - question: "How do you verify agent workflow outcomes in production?"
    answer: "Pull evidence from systems of record — ArgoCD, Datadog, Grafana — instead of trusting self-reported success. Verification gates should be deterministic where possible."
---

**AI agent workflows** are multi-stage pipelines — not a single chat turn. They fail differently than single-shot chat: when every stage depends on the last, end-to-end debugging becomes a whodunit — and models will narrate confident conclusions on top of broken middles.

These posts cover how we **bring up**, **orchestrate**, and **verify** production agent pipelines.

Short path for evals and the supervised E2E loop: [Agent evals starter pack](/start/agent-evals/).

A company-site version of the bring-up write-up also lives on StackGen: [How We Debug Multi-Stage AI Agent Workflows](https://stackgen.com/blog/how-we-debug-multi-stage-ai-agent-workflows). Primary deep-link on this site: [How We Debug Multi-Stage AI Agent Workflows](/blog/bring-up-agent-workflows-like-hardware/).

Part of the series [Building an Enterprise AI Agent Platform in Go](/series/enterprise-ai-agents-go/).

## Featured posts

| Post | What you'll learn |
|------|-------------------|
| [From Vague GitHub Issue to PR with Aiden](/blog/from-vague-github-issue-to-pr-with-aiden/) | Board SDLC: Specify→Research→Plan comments, Status hops, optional review PR — and why card-drag ≠ issue webhook |
| [How We Debug Multi-Stage AI Agent Workflows](/blog/bring-up-agent-workflows-like-hardware/) | Green one stage at a time; golden gates; score effects not transcripts |
| [Evidence-Gated RCA — Prove, Then Narrate](/blog/evidence-gated-multiplane-rca/) | Fixed DAG, structural evals, compound-AI orchestration for SRE RCA |
| [Evidence-Based Verification](/blog/evidence-based-verification/) | Don't trust self-report — check ArgoCD, Datadog, systems of record |
| [Is the Task Actually Done?](/blog/is-the-task-actually-done/) | Goal-scoped completion loops — independent checks, budgets, mutation-safe retries |
| [Beyond Confluence Runbooks](/blog/beyond-confluence-runbooks/) | Executable GitOps triage vs Confluence narrative — split the corpus |
| [Your RCA Agent Needs a Map](/blog/agents-need-a-map-not-a-script/) | Topology, verify-first probes, and learn-from-verdict over runbook-only agents |
| [From Demo to Deploy — Failure Modes with Receipts](/blog/demo-to-deploy-receipts/) | Umbrella of production-hardening failure modes with receipts |
| [The Diary Learning Loop](/blog/diary-learning-loop/) | Organizational learning: propose → human approve → materialize |
| [The Hypothesis Ladder](/blog/hypothesis-ladder/) | On-call RCA discipline: elimination before narrative |
| [AI Agent Root Cause Analysis — Curiosity Before Confidence](/blog/curiosity-before-confidence/) | Soft prompts vs hard gates for AI RCA; batch validation to stop agent thrash |
| [AI Agent Root Cause Analysis — Evidence Discarded After the Lead](/blog/evidence-discarded/) | Dig found the lead, then abandoned it for peer noise — transcript gates that catch discard |
| [AI Agent Loop Detection — Don't Throw Away the Answer](/blog/ai-agent-loop-detection-salvage/) | Preserve the best evidence-backed answer when repetition stops a run |
| [How to Steer an AI Agent Mid-Run Without Starting Over](/blog/steer-ai-agents-mid-run/) | Apply additive human feedback at safe iteration boundaries |
| [Single-Agent vs Multi-Agent Orchestration: How to Choose](/blog/single-agent-vs-multi-agent/) | Decision framework from a fair triage A/B — both shapes have a home |
| [Fair Agent Evals: Don't Compare Until Tools Match](/blog/fair-agent-evals-before-performance/) | Tool-access parity before planner vs single-agent benchmarks (AppWorld series pt. 1) |
| [Agent Orchestration Tax After a Fair Eval](/blog/agent-orchestration-tax-evals/) | Tokens, iterations, and tool-call overhead when fairness is fixed (pt. 2) |
| [AI Agent Eval Failure Modes](/blog/ai-agent-eval-failure-modes/) | Budget, PII placeholders, and self-report vs judge (pt. 3) |
| [Stop Spawning Duplicate Workers](/blog/stop-duplicate-agent-workers-handoff-gate/) | Handoff gate sequel: fairness 5/5, lower token tax, harness tuning (pt. 4) |
| [Running AppWorld Locally for Aiden Agent Evals](/blog/running-appworld-locally-genie-agent-eval/) | Docker Compose, official MCP HTTP, health gates, and setup pitfalls (pt. 5 — ops prerequisite) |
| [How to Evaluate AI Agents: Clarify + Zero-Tool Failures](/blog/how-to-evaluate-ai-agents-clarifying-questions-zero-tool-calls/) | Unattended eval harness rules: deny clarify, fail zero-tool workers, MCP vs plan layers, policy in TOML (pt. 6) |
| [Multi-Agent vs Single-Agent: MCP Tool Tax + pass@k](/blog/multi-agent-vs-single-agent-mcp-tool-tax-pass-at-k/) | When planning beats reacting; 453-tool catalog tax; 292-byte handoffs; pass@1 vs pass@3 (pt. 7) |
| [Simple vs Plan: When to Use Which](/blog/simple-vs-plan-when-to-use-which/) | Smoke cohort: plan wins some, ties some; cost tax vs fit — both modes stay in the toolkit (pt. 8) |
| [Why Coding Harnesses Stopped Building 'Multi-Agent by Default'](/blog/why-coding-agents-stopped-multi-agent-by-default/) | 10-harness synthesis (Claude Code, Codex, Cursor, Cognition, MAST): `Reason → Lightweight Probe → Selective Delegation` |
| [Engineering Plan Mode & Prefix-Cached Fork Subagents in Go](/blog/plan-mode-guard-context-fork-subagents-go/) | Deterministic `PlanModeGuard`, `ClearContextOnPlanAccept`, `ContextIsolated` vs. KV-cached `ContextFork`, and single-writer Git worktrees |
| [From Vibes to Contracts](/blog/from-vibes-to-contracts-agent-evals/) | Eval sets, rubrics vs criteria, grader stack, pass^k |
| [AI Agent Evaluation: Why the Grader Must Be Separate](/blog/ai-agent-evaluation-separate-grader/) | Agent model ≠ judge model; build for the trial OS |
| [The AI Agent Testing Pyramid](/blog/ai-agent-testing-pyramid/) | What belongs in CI vs weekly live trials |
| [Deterministic Checks vs LLM-as-a-Judge](/blog/deterministic-checks-vs-llm-judge/) | Grade the deliverable, not a scripted tool path |
| [How to Test AI Agent Loops Without Overfitting](/blog/test-ai-agent-loops-with-evidence/) | Evidence completeness over name-ban loop detection |
| [Multi-Agent Handoff Testing](/blog/multi-agent-handoff-testing-context-loss/) | Short brief contracts; mutation tests for context loss |
| [AI Agent Evals in CI/CD](/blog/ai-agent-evals-cicd-flakes/) | Opt-in suites, best attempt, fail missing baseline tasks |
| [Supervised E2E Learning Loop](/blog/supervised-e2e-learning-loop/) | Draft PRs are proposals; humans close with deploy and re-assert |
| [Two E2E Feedback Loops](/blog/supervised-e2e-learning-loop/#two-loops-coverage-and-failures) | Product-change coverage vs failure RCA as separate loops |
| [When Is an E2E Finding Closed?](/blog/supervised-e2e-learning-loop/#when-is-a-finding-closed) | Authority boundaries and a seven-point closure checklist |
| [E2E Learning Loop Blind Spots](/blog/supervised-e2e-learning-loop/#eight-blind-spots-that-keep-the-loop-open) | Skip-as-success and other bookkeeping failures |

{% include subscribe.html %}
