---
layout: page
title: Go agent runtime starter pack
permalink: /start/go-runtime/
description: "Five production notes on AI agent runtimes in Go — what a runtime is, Go vs Python, the platform split, and how we debug multi-stage workflows."
faqs:
  - question: "Where should I start if I'm evaluating Go for AI agents?"
    answer: "Read what an agent runtime is, why Go beats Python for long-running production loops, then the runtime-vs-platform split and how we bring up multi-stage workflows one gate at a time."
  - question: "Is this a tutorial to build an agent framework?"
    answer: "No. These are practitioner lessons from shipping a production runtime and platform — trade-offs and failure modes, not a build-along blueprint."
---

A short path for engineers choosing a language and architecture for production agent loops.

## The five posts

1. **[What Is an AI Agent Runtime?](/blog/what-is-an-ai-agent-runtime/)** — the loop vs chatbot, notebook, or platform  
2. **[Python vs Go for AI Agents](/blog/why-go/)** — concurrency, deploy shape, when Python still wins  
3. **[AI Agent Runtime vs Platform](/blog/aiden-platform/)** — why we split the embeddable loop from multi-tenant packaging  
4. **[Go Platform Architecture at Speed](/blog/anatomy-of-a-platform/)** — growing fast without drowning  
5. **[How We Debug Multi-Stage AI Agent Workflows](/blog/bring-up-agent-workflows-like-hardware/)** — stage gates beat one-shot demos  

Company-site version of that last post: [How We Debug Multi-Stage AI Agent Workflows](https://stackgen.com/blog/how-we-debug-multi-stage-ai-agent-workflows).  

## Next

- Hub: [AI agent runtime](/topics/ai-agent-runtime/) · [Go AI agents](/topics/go-ai-agents/)  
- Related: [Why Coding Harnesses Stopped Building 'Multi-Agent by Default' (`#94`)](/blog/why-coding-agents-stopped-multi-agent-by-default/) · [Engineering Plan Mode & Prefix-Cached Fork Subagents in Go (`#95`)](/blog/plan-mode-guard-context-fork-subagents-go/) · [Cache-Aware Context Compaction & CCR in Go](/blog/cache-aware-context-compaction-kv-cache-ccr/) · [AST-Based Shell Severity & 5-Tier Tool Approvals in Go](/blog/ast-shell-severity-five-tier-tool-approvals-go/) · [Building a Native VS Code Agent Harness in Go (AHP)](/blog/vscode-agent-harness-protocol-go-subagents/) · [Why gocloud.dev/secrets Fails Database Envelope Encryption](/blog/gocloud-secrets-keeper-vs-database-envelope-encryption-go/) · [Best way to debug a multi-step AI agent](/blog/best-way-to-debug-multi-step-ai-agent/) · [Chat Completions vs Responses API](/blog/chat-completions-vs-responses-api/) · [Runtime: what to measure before you buy](/blog/ai-agent-runtime-what-to-measure-before-you-buy/) · [Claim-aware evidence packing](/blog/claim-aware-evidence-packing/)  
- Full series: [Building an Enterprise AI Agent Platform in Go](/series/enterprise-ai-agents-go/?q=golang)  
- On-call path: [SRE on-call starter pack](/start/sre-on-call/)

{% include subscribe.html %}
