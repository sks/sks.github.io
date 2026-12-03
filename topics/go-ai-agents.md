---
layout: page
title: Go AI Agents
permalink: /topics/go-ai-agents/
description: "Go vs Python for AI agents, plus Go platform architecture and why we split the runtime from multi-tenant orchestration."
hub: go-ai-agents
faqs:
  - question: "Why use Go instead of Python for AI agents?"
    answer: "Concurrency, single-binary deployment, and static typing for tool middleware and workflow gates. Python wins for research and notebook iteration; Go wins for long-running production agent runtimes."
  - question: "What is an AI agent runtime vs a platform?"
    answer: "The runtime is the Go loop that plans, calls tools, and manages context. The platform adds tenancy, policy, durable workflows, and IaC-configured agents — see what-is-an-ai-agent-runtime, why-go, and aiden-platform."
  - question: "When should you not choose Go for agents?"
    answer: "When your team lacks Go depth, when you need tight HuggingFace or notebook integration, or when iteration speed on prompts matters more than runtime discipline."
  - question: "How do you structure an enterprise agent platform in Go?"
    answer: "Split the single-user agent runtime from the multi-tenant platform layer — policy, tenancy, durable workflows, and IaC-configured agents belong in the platform, not the core loop."
---

Every AI framework defaults to Python. We built ours in **Go** — and we'd do it again for production enterprise agents. These posts explain the trade-offs, the architecture patterns, and when you shouldn't follow our path.

**Fast path:** [Go agent runtime starter pack](/start/go-runtime/).

Part of the series [Building an Enterprise AI Agent Platform in Go](/series/enterprise-ai-agents-go/).

Related hub: [AI agent runtime](/topics/ai-agent-runtime/) — definition and production failure modes for the loop itself.

## Featured posts

| Post | What you'll learn |
|------|-------------------|
| [What Is an AI Agent Runtime?](/blog/what-is-an-ai-agent-runtime/) | Plain definition of the production agent loop |
| [Go vs Python for AI Agents — Why We Chose Go](/blog/why-go/) | Language decision for a production agent runtime |
| [Go Platform Architecture at Speed — Without Drowning](/blog/anatomy-of-a-platform/) | Growing a Go codebase fast without drowning in complexity |
| [AI Agent Runtime vs Platform — Why We Split Them](/blog/aiden-platform/) | CLI agent vs enterprise multi-tenant platform |
| [Prompt Caching for AI Agents Is an Architecture Problem](/blog/prompt-caching-ai-agents/) | Stable context, early compaction, isolated helpers, and delegated budgets |
| [Claim-Aware Evidence Packing](/blog/claim-aware-evidence-packing/) | Pack verifier bags around claim tokens; fail open on truncation; keep the runtime domain-agnostic |
| [Cache-Aware Context Compaction: Byte-Stable KV Prefixes & CCR Handles](/blog/cache-aware-context-compaction-kv-cache-ccr/) | Freezing `Request.Tools` on cache-capable models, ephemeral tail `<memory-context>`, and zero-LLM `⟦ccr:sha256⟧` compaction (`trpc-agent-go` + Go runtime) |
| [Why Regex Guardrails Fail: AST-Based Shell Severity (mvdan/sh) & 5-Tier Approvals](/blog/ast-shell-severity-five-tier-tool-approvals-go/) | Pure-Go Bash AST classification (`mvdan.cc/sh/v3/syntax`), `expr-lang/expr` rules, `TurnOrigin` escalation, and forced one-time HITL |
| [Building a Native VS Code Agent Harness in Go (Agent Host Protocol & Stateful Subagents)](/blog/vscode-agent-harness-protocol-go-subagents/) | JSON-RPC 2.0 AHP server (`pkg/ahp`), typed subagent archetypes, stateful `running → idle` multi-turn subagents, SQLite Todo DAGs, and Git worktrees |
| [Why Coding Harnesses Stopped Building 'Multi-Agent by Default' (Reason → Probe → Delegate)](/blog/why-coding-agents-stopped-multi-agent-by-default/) | Why Turn-1 swarms burn `15×` tokens and collide on writes, `46.9%` filesystem offload wins, 6 MAST failure modes, and selective subagent routing |
| [Engineering Plan Mode & Prefix-Cached Fork Subagents in Go (PlanModeGuard & ContextFork)](/blog/plan-mode-guard-context-fork-subagents-go/) | Two-layer `PlanModeGuard` (`mvdan/sh` AST + `ClearContextOnPlanAccept`), lean `ContextIsolated` vs. byte-identical `ContextFork`, output sanitization, and `errgroup` worktrees |
| [Why gocloud.dev/secrets (Keeper) Fails Database Envelope Encryption in Go](/blog/gocloud-secrets-keeper-vs-database-envelope-encryption-go/) | Whole-payload 4 KB KMS calls with static context vs. per-row DEK wrapping + AES-256-GCM `(table, column, row_id)` AAD binding |
| [Why Branch-Pinned GitHub OIDC (refs/heads/main) Is Not Enough](/blog/github-actions-oidc-job-workflow-ref-terraform-state-blast-radius/) | `job_workflow_ref` custom OIDC subject claims, Protected Environment Plan/Apply splits, and closing the `ReadOnlyAccess` S3 `.tfstate` trap |
| [Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Closing the Cloud Privilege Gap That Package SBOMs Miss](/blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/) | Candid engineering breakdown: `git diff` for Cloud API calls on PRs, AI/code/human decision boundaries, protecting cold failover paths from 30-day CloudTrail pruning, and honest static AST limits |
| [Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Cloud Native Whitepaper Specification](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/) | Standalone technical whitepaper specification, normative schemas, Three-Plane Triad, OpenSSF Gemara control catalog, and NIST SSDF v1.1 mapping |
| [Why Cloud Audit Logs Mislead Automated Triage](/blog/zero-config-multicloud-forensic-attribution-audit-cli/) | Normalizing silent CLI query-window truncation, opaque federated/deleted principal IDs, and `AccessDenied` guardrail verdicts |
| [Why 'Demoting to Read-Only' Is Not Zero Trust: Workload-Scoped Cloud Access in OpenTofu](/blog/zero-trust-cloud-access-per-rg-org-policies-opentofu/) | Replacing root-level Readers with workload-scoped RBAC, decoupled identity administration, and all-region account baselines |
| [Hardening Multi-Account AWS Bastion Hubs and EKS Trust Boundaries](/blog/hardening-aws-bastion-externalid-rotation-eks-pod-identity/) | Closing the `aws:PrincipalOrgID` bastion pivot, zero-downtime dual-`sts:ExternalId` rotation, and the `eks:*` `CreateAccessEntry` escalation trap |
| [GitHub Organization Rulesets as Code, Action Allowlists & zizmor Workflow Gates](/blog/github-organization-rulesets-opentofu-zizmor-workflow-gate/) | Fixing the `refs/heads/main*` OIDC wildcard bug, codifying `github_organization_ruleset`, and catching workflow injection with `zizmor` |

{% include subscribe.html %}
