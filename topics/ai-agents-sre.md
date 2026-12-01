---
layout: page
title: AI Agents for SRE
permalink: /topics/ai-agents-sre/
description: "SRE AI agents for incident triage, RCA, and on-call: what helps versus demo theater, plus observability, evals, and evidence gates."
hub: ai-agents-sre
faqs:
  - question: "What are SRE AI agents?"
    answer: "AI agents that help site reliability and on-call teams triage incidents, query observability and change planes, and draft evidence-backed next steps — with budgets and human review, not open-ended auto-remediation theater."
  - question: "What actually helps on-call SRE teams with AI agents?"
    answer: "Parallel context gathering with bounded tool loops, evidence from observability planes, and human-reviewable outputs — not open-ended autonomous remediation in the first iteration."
  - question: "How do you observe AI agent workloads in production?"
    answer: "Traditional APM misses agent-specific failure modes. You need session-level traces, tool-call attribution, token budgets, and eval gates — not just request latency."
  - question: "How do you control LLM costs for agent sessions?"
    answer: "Treat context as an operating budget: tiered memory, tool response compression, doom-loop detection, and per-session FinOps loops — cheaper models alone are not a strategy."
  - question: "How should AI agents do root cause analysis without guessing?"
    answer: "Use a hypothesis ladder: establish identity and onset before change theories, keep competing branches parallel until evidence rules them out, and prove before narrating — not one fluent hero narrative. Soft prompts alone won't stop early closure; fail-closed checks should refuse confidence while required digs remain unattempted."
  - question: "What if the agent found evidence but still gave up?"
    answer: "That is abandon-after-lead — different from inventing under emptiness. When the rule payload matches the pasted alert, ignore mismatched firing peers, pin query windows to fire time, and require Theory to cite the strongest metric or log lead instead of restating the checklist."
---

**SRE AI agents** sit at the intersection of on-call pain and demo hype. Start with the **[SRE on-call starter pack](/start/sre-on-call/)** (five posts), or [What Are SRE AI Agents?](/blog/what-are-sre-ai-agents/) for the plain definition, then dig into triage, RCA, and observability below.

**New here?** Definition → [incident triage hub](/topics/ai-incident-triage/) → [how we evaluate RCA](/blog/how-to-evaluate-ai-agent-root-cause-analysis/). For suite growth after live digs, see the [supervised E2E learning loop](/blog/supervised-e2e-learning-loop/).

Also see [AI incident triage](/topics/ai-incident-triage/) for the on-call-specific landing page. Pocket checklists: [evidence-gated RCA](/checklists/evidence-gated-rca/) · [“done” checks](/checklists/agent-done/) · [SRE as service](/checklists/sre-as-service/).

**Also read:** [Service Rendered Efficiently](/series/service-rendered-efficiently/) — culture and product decisions when AI investigation is a service for on-call, not an engineering credibility project. Starter: [SRE as service](/start/sre-as-service/).

Part of the series [Building an Enterprise AI Agent Platform in Go](/series/enterprise-ai-agents-go/).

## Featured posts

| Post | What you'll learn |
|------|-------------------|
| [What Are SRE AI Agents?](/blog/what-are-sre-ai-agents/) | Plain definition — triage vs RCA vs remediation |
| [AI Incident Triage for SREs — What Actually Helps On-Call](https://stackgen.com/blog/ai-incident-triage-for-sres-what-works-on-call) | Practitioner take on what helps on-call vs demo theater (on StackGen) |
| [You Can't Debug What You Can't See — Observability for AI Agents](/blog/observability/) | Why traditional APM fails for agent workloads |
| [LLM Tokenomics for Production Agents — Context Budgets as an Operating Model](/blog/maintaining-tokenomics-with-aiden/) | Context budgets, compression, FinOps operating model |
| [Is the Task Actually Done?](/blog/is-the-task-actually-done/) | When "done" needs an independent check — goal-scoped loops without melting the bill |
| [Beyond Confluence Runbooks](/blog/beyond-confluence-runbooks/) | When GitOps triage beats wiki playbooks for agents — and when it doesn't |
| [From Demo to Deploy — Failure Modes with Receipts](/blog/demo-to-deploy-receipts/) | Polite demo→prod failures and the receipts checklist for production-ready claims |
| [The Diary Learning Loop](/blog/diary-learning-loop/) | Daily digests → human-approved workflow and policy proposals |
| [The Hypothesis Ladder](/blog/hypothesis-ladder/) | Hypothesis-driven RCA — identity before depth, parallel branches, prove then narrate |
| [AI Agent Root Cause Analysis — Curiosity Before Confidence](/blog/curiosity-before-confidence/) | Soft prompts don't stop bad AI RCA — hard gates, batched validation, curiosity before confidence |
| [Be Creative. Don't Invent.](/blog/be-creative-do-not-invent/) | When stuck, search harder — don't fabricate IDs, metrics, or a tidy root cause |
| [AI Agent Root Cause Analysis — Evidence Discarded After the Lead](/blog/evidence-discarded/) | AI agent RCA fails when digs find a lead and discard it — peer noise, fire-time windows, transcript gates |
| [AI Agent Loop Detection — Don't Throw Away the Answer](/blog/ai-agent-loop-detection-salvage/) | Keep useful incident findings when the agent's finishing loop stalls |
| [PII Redaction for AI Agents](/blog/pii-redaction-ai-agents/) | Protect model history while preserving authorized operator debugging |
| [Single-Agent vs Multi-Agent Orchestration: How to Choose](/blog/single-agent-vs-multi-agent/) | When single-agent vs multi-agent fits SRE triage — fair A/B, both sides |
| [AI SRE Agent Benchmarks: Wall Time, Tools, Tokens](/blog/ai-sre-agent-benchmarks-wall-time-tools-tokens/) | Fair scorecard — wall time, tool calls, payload bytes, ReAcTree tax |
| [What Is ReAcTree?](/blog/what-is-reactree/) | Hierarchical agent trees vs single-agent ReAct — plain English |
| [Six Model×Orchestration Combos on One Alert+Logs Job](/blog/six-model-mode-combos-alert-logs-bench/) | xAI / gpt-5.4 / Responses × single-agent·hierarchical — wall, tokens, cost, correctness |
| [Same Incident, Five Models](/blog/same-problem-sre-model-bake-off/) | Freeze one checkout outage, swap investigator models — Fable 5 won, the composite score did not rank |
| [How to Evaluate an AI Agent for RCA](/blog/how-to-evaluate-ai-agent-root-cause-analysis/) | Checklist-first RCA grading sheet from a live dual-part prompt |
| [Canary First: Consistency Evals for Live SRE Investigate](/blog/canary-first-sre-investigate-consistency-evals/) | Nightly black-box investigate — canary before tokens, draft ≠ done, concurrence |
| [Service Rendered Efficiently](/blog/service-rendered-efficiently/) | Culture frame — AI investigation as a service product, not engineering cred |
| [Stop Re-Investigating the Same Alert](/blog/stop-re-investigating-the-same-alert/) | Reuse-first policy; investigations per alert as a service metric |
| [Why HTTP 200 Lies About AI Agents: Three Production SLOs and Two PromQL Traps](/blog/three-slos-ai-agent-platform-mcp-schema-world-model-triage/) | Measuring MCP Tool Schema Availability, World-Model Catch-Up, and 7-day Triage Wedges — plus `or vector(0)` and `otel_scope_name` PromQL fixes |
| [Why Cloud Audit Logs Mislead Automated Triage](/blog/zero-config-multicloud-forensic-attribution-audit-cli/) | Normalizing silent CLI query-window truncation, opaque federated/deleted principal IDs, and `AccessDenied` guardrail verdicts |

{% include subscribe.html %}
