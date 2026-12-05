---
layout: page
title: Talks
permalink: /talks/
sitemap: false
robots: noindex
description: Conference talks and slide decks on AI agents, observability, and production SRE — by Sabith K S. Unlisted — share the direct URL.
---

# Talks

Unlisted category on [productionnotes.dev](https://productionnotes.dev/). Not linked from the site nav or blog posts — use a direct URL.

Slide sources live in this repo. PDF and HTML exports are built locally with `make talk-conf42`.

## Conf42 Observability 2026

**You Can't Debug What You Can't See: Observability for AI Agents**

- **Event:** [Conf42 Observability 2026](https://www.conf42.com/obs2026) — online, September 10, 2026
- **Duration:** 30 minutes (recorded)
- **Direct page:** [/talks/](/talks/) (this page)
- **Source:** [`talks/conf42-observability-2026/deck.md`](https://github.com/sks/sks.github.io/blob/main/talks/conf42-observability-2026/deck.md)
- **Speaker notes:** [`speaker-notes.md`](https://github.com/sks/sks.github.io/blob/main/talks/conf42-observability-2026/speaker-notes.md)
- **Transcript:** [`transcript.md`](https://github.com/sks/sks.github.io/blob/main/talks/conf42-observability-2026/transcript.md)
- **Demo agent (debug zip):** [`DEMO-AGENT.md`](https://github.com/sks/sks.github.io/blob/main/talks/conf42-observability-2026/DEMO-AGENT.md) · [`obs-debug-zip.yaml`](https://github.com/sks/sks.github.io/blob/main/talks/conf42-observability-2026/obs-debug-zip.yaml)
- **Canonical essay:** [You Can't Debug What You Can't See](/blog/observability/) (also [featured on CNCF](https://www.cncf.io/blog/2026/08/04/you-cant-debug-what-you-cant-see-observability-for-ai-agents/))
- **Deep dives:** [When agent observability lies](/blog/when-agent-observability-lies/) · [One zip per conversation](/blog/one-zip-one-conversation/)

Build the deck:

```bash
make talk-conf42
# outputs: talks/conf42-observability-2026/exports/deck.pdf and deck.html
```

---

## ASWF Open Source Forum 2027 (Linux Foundation)

**Event:** [Academy Software Foundation (ASWF) Open Source Forum 2027](https://events.linuxfoundation.org/aswf-open-source-forum/) — February 18, 2027 · Los Angeles, CA  
**CFP Portal:** [sessionize.com/open-source-forum-2027](https://sessionize.com/open-source-forum-2027/)

### Talk A (`chinit`): Replacing 3,600 Lines of Cloud-Init Bash with One Go Binary

**Petabyte-Scale Pipeline & Render Telemetry on Ephemeral Cloud VMs with Open-Source `chinit` and Content-Addressed S3**

- **Track:** New Pipeline Tools and Technologies (20-minute Session Presentation / 10-minute Lightning Cut)
- **Technical Paper:** [`talks/aswf-open-source-forum-2027-chinit/paper.md`](https://github.com/sks/sks.github.io/blob/main/talks/aswf-open-source-forum-2027-chinit/paper.md)
- **Slide Deck Source:** [`talks/aswf-open-source-forum-2027-chinit/deck.md`](https://github.com/sks/sks.github.io/blob/main/talks/aswf-open-source-forum-2027-chinit/deck.md)
- **Speaker Notes & CFP Package:** [`speaker-notes.md`](https://github.com/sks/sks.github.io/blob/main/talks/aswf-open-source-forum-2027-chinit/speaker-notes.md)
- **Spoken Script / Transcript:** [`transcript.md`](https://github.com/sks/sks.github.io/blob/main/talks/aswf-open-source-forum-2027-chinit/transcript.md)
- **Open-Source Repository (Apache-2.0):** [`github.com/stackgenhq/chinit`](https://github.com/stackgenhq/chinit) · [Documentation](https://stackgenhq.github.io/chinit/)
- **Canonical Essays:** [Meet `chinit`: Running ClickHouse on Plain Cloud VMs Without Missing Kubernetes](/blog/announcing-chinit-clickhouse-vms-vs-operator/) · [One Binary to Bootstrap a Node](/blog/chinit-one-binary-node-bootstrap/) · [100 TB/Day ClickHouse on AWS](/blog/clickhouse-100tb-day-cas-nvme-spot-data-flow/) · [12-Hour 30 TB/Day CAS Soak ($0.0029/GB)](/blog/clickhouse-cas-cpp-internals-12h-30tb-soak/)

### Talk B (`cce-action` E-SBOM): Beyond Package SBOMs — Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)

**Catching AI Coding Agent Privilege Drift in Studio & Cloud Production Pipelines**

- **Track:** AI and Machine Learning / New Pipeline Tools and Technologies (20-minute Session Presentation / 10-minute Lightning Cut)
- **Technical Paper:** [`talks/aswf-open-source-forum-2027-esbom/paper.md`](https://github.com/sks/sks.github.io/blob/main/talks/aswf-open-source-forum-2027-esbom/paper.md)
- **Slide Deck Source:** [`talks/aswf-open-source-forum-2027-esbom/deck.md`](https://github.com/sks/sks.github.io/blob/main/talks/aswf-open-source-forum-2027-esbom/deck.md)
- **Speaker Notes & CFP Package:** [`speaker-notes.md`](https://github.com/sks/sks.github.io/blob/main/talks/aswf-open-source-forum-2027-esbom/speaker-notes.md)
- **Spoken Script / Transcript:** [`transcript.md`](https://github.com/sks/sks.github.io/blob/main/talks/aswf-open-source-forum-2027-esbom/transcript.md)
- **Open-Source Artifacts:** [E-SBOM Portal (`code-context-engine.github.io`)](https://code-context-engine.github.io/) · [Reference Demo & PR #1](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1) · [GitHub Action (`stackgenhq/cce-action@v1`)](https://github.com/stackgenhq/cce-action)
- **Canonical Essays:** [Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Cloud Native Whitepaper Specification](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/) · [Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Closing the Cloud Privilege Gap That Package SBOMs Miss](/blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/)

Build both ASWF Open Source Forum 2027 slide decks:

```bash
make talks-aswf
# outputs:
#   talks/aswf-open-source-forum-2027-chinit/exports/deck.pdf and deck.html
#   talks/aswf-open-source-forum-2027-esbom/exports/deck.pdf and deck.html
```

---

## Talk C (`opa-ast-agent-guardrails-2027`): System Prompts Are Not Authorization

**Enforcing Deterministic Guardrails on AI Agent Tool Calls with Open Policy Agent (OPA) and AST Shell Analysis (`mvdan/sh`)**

- **Target Conferences:** BSidesSF 2027 · KCD Texas 2027 · OWASP BASC 2027 · TechMentor & Cybersecurity Live 2027 · SunSecCon 2027 · ACM-IEEE WIE Twin Cities 2027 · AGNTCon + MCPCon North America 2027
- **Technical Paper:** [`talks/opa-ast-agent-guardrails-2027/paper.md`](https://github.com/sks/sks.github.io/blob/main/talks/opa-ast-agent-guardrails-2027/paper.md)
- **Slide Deck Source (20 slides):** [`talks/opa-ast-agent-guardrails-2027/deck.md`](https://github.com/sks/sks.github.io/blob/main/talks/opa-ast-agent-guardrails-2027/deck.md)
- **Speaker Notes & Multi-Conference CFP Package:** [`speaker-notes.md`](https://github.com/sks/sks.github.io/blob/main/talks/opa-ast-agent-guardrails-2027/speaker-notes.md)
- **Spoken Script / Transcript:** [`transcript.md`](https://github.com/sks/sks.github.io/blob/main/talks/opa-ast-agent-guardrails-2027/transcript.md)
- **Open-Source Lab Repository:** [`samples/aiden-opa-policies`](https://github.com/sks/sks.github.io/tree/main/samples/aiden-opa-policies)
- **Canonical Essays:** [Why Open Policy Agent for AI Agent Guardrails](/blog/why-opa-for-ai-agent-guardrails/) · [Why Regex Guardrails Fail: AST-Based Shell Severity (`mvdan/sh`) and 5-Tier Tool Approvals in Go](/blog/ast-shell-severity-five-tier-tool-approvals-go/) · [Authorize AI Agent Tool Calls with OPA](/blog/authorize-ai-agent-tool-calls-opa/) · [Time-Based AI Agent Policies with OPA](/blog/time-based-ai-agent-policies-opa/)

---

## Talk D (`reactree-evidence-gated-rca-2027`): From Vibes to Verification Contracts

**Stopping Autonomous SRE Agents from Hallucinating Root Causes with `ReAcTree` and Evidence-Gated Multi-Plane RCA**

- **Target Conferences:** Replay 2027 (Temporal) · Arc of AI 2027 · ACM-IEEE WIE Twin Cities 2027 · Visual Studio Live! & AI Live! 2027 · DevOpsDays Raleigh / Atlanta / Nashville 2027
- **Technical Paper:** [`talks/reactree-evidence-gated-rca-2027/paper.md`](https://github.com/sks/sks.github.io/blob/main/talks/reactree-evidence-gated-rca-2027/paper.md)
- **Slide Deck Source (18 slides):** [`talks/reactree-evidence-gated-rca-2027/deck.md`](https://github.com/sks/sks.github.io/blob/main/talks/reactree-evidence-gated-rca-2027/deck.md)
- **Speaker Notes & Multi-Conference CFP Package:** [`speaker-notes.md`](https://github.com/sks/sks.github.io/blob/main/talks/reactree-evidence-gated-rca-2027/speaker-notes.md)
- **Spoken Script / Transcript:** [`transcript.md`](https://github.com/sks/sks.github.io/blob/main/talks/reactree-evidence-gated-rca-2027/transcript.md)
- **Canonical Essays:** [What Is ReAcTree?](/blog/what-is-reactree/) · [ReAcTree Bugs We Hit in Production](/blog/reactree-bugs/) · [Evidence-Gated RCA — Prove, Then Narrate](/blog/evidence-gated-multiplane-rca/) · [Measure the Firing Expression First](/blog/measure-the-firing-expression-first/) · [The AI Agent Testing Pyramid](/blog/ai-agent-testing-pyramid/) · [Why the Grader Must Be Separate](/blog/ai-agent-evaluation-separate-grader/)

---

## Talk E (`go-agent-context-engineering-ccr-mcp-2027`): Context Engineering for Long-Running Go AI Agents

**Cache-Aware Context Compaction (CCR), `Pensieve` Self-Pruning Memory, Opaque Cursor Spill Paging, and the VS Code Agent Harness Protocol (AHP)**

- **Target Conferences:** AGNTCon + MCPCon North America 2027 · AI Context New York 2027 · Visual Studio Live! & AI Live! 2027 · AI & Copilot Summit 2027 · Arc of AI 2027
- **Technical Paper:** [`talks/go-agent-context-engineering-ccr-mcp-2027/paper.md`](https://github.com/sks/sks.github.io/blob/main/talks/go-agent-context-engineering-ccr-mcp-2027/paper.md)
- **Slide Deck Source (18 slides):** [`talks/go-agent-context-engineering-ccr-mcp-2027/deck.md`](https://github.com/sks/sks.github.io/blob/main/talks/go-agent-context-engineering-ccr-mcp-2027/deck.md)
- **Speaker Notes & Multi-Conference CFP Package:** [`speaker-notes.md`](https://github.com/sks/sks.github.io/blob/main/talks/go-agent-context-engineering-ccr-mcp-2027/speaker-notes.md)
- **Spoken Script / Transcript:** [`transcript.md`](https://github.com/sks/sks.github.io/blob/main/talks/go-agent-context-engineering-ccr-mcp-2027/transcript.md)
- **Upstream PRs:** [`trpc-group/trpc-agent-go#2097` (*Pensieve Context Self-Pruning*)](https://github.com/trpc-group/trpc-agent-go/pull/2097) · [`mark3labs/mcp-go#109`](https://github.com/mark3labs/mcp-go/pull/109) · [`microsoft/vscode#350256`](https://github.com/microsoft/vscode/pull/350256)
- **Canonical Essays:** [Cache-Aware Context Compaction (CCR)](/blog/cache-aware-context-compaction-kv-cache-ccr/) · [Building a Native VS Code Agent Harness in Go (AHP)](/blog/vscode-agent-harness-protocol-go-subagents/) · [Pensieve — Memory Management for AI Agents](/blog/pensieve-memory/) · [Cursor Paging for Spilled Agent Tool Output](/blog/cursor-paging-spilled-agent-tool-output/)

---

## Talk F (`grafanacon-otel-clickhouse-100tb-2027`): 100 TB/Day Observability for Humans and AI Agents

**Grafana Scenes, OpenTelemetry Span Logs, `TYPE text` Skipping Indexes, and ClickHouse Content-Addressed S3 at $0.0015/GB**

- **Target Conferences:** GrafanaCON 2027 (New York, NY) · KCD Texas 2027 (Austin, TX) · DevOpsDays 2027 · Percona Live Bay Area 2027
- **Technical Paper:** [`talks/grafanacon-otel-clickhouse-100tb-2027/paper.md`](https://github.com/sks/sks.github.io/blob/main/talks/grafanacon-otel-clickhouse-100tb-2027/paper.md)
- **Slide Deck Source (16 slides):** [`talks/grafanacon-otel-clickhouse-100tb-2027/deck.md`](https://github.com/sks/sks.github.io/blob/main/talks/grafanacon-otel-clickhouse-100tb-2027/deck.md)
- **Speaker Notes & Multi-Conference CFP Package:** [`speaker-notes.md`](https://github.com/sks/sks.github.io/blob/main/talks/grafanacon-otel-clickhouse-100tb-2027/speaker-notes.md)
- **Spoken Script / Transcript:** [`transcript.md`](https://github.com/sks/sks.github.io/blob/main/talks/grafanacon-otel-clickhouse-100tb-2027/transcript.md)
- **Canonical Essays:** [Official CNCF Blog: You Can't Debug What You Can't See](https://www.cncf.io/blog/2026/08/04/you-cant-debug-what-you-cant-see-observability-for-ai-agents/) · [ClickHouse Full-Text Skipping Indexes (`TYPE text`) and Altinity Hybrid Tables (`MergeTree` + `Iceberg`)](/blog/clickhouse-full-text-index-hybrid-tables-iceberg/) · [Observability Tools Agents Actually Call](/blog/observability-tools-agents-actually-call/) · [100 TB/Day ClickHouse on AWS](/blog/clickhouse-100tb-day-cas-nvme-spot-data-flow/)

## Talk G (`mcp-security-oauth2-pitfalls-2027`): Beyond `localhost` `stdio`

**Securing Multi-Tenant Model Context Protocol (MCP) Gateways, 3-Legged OAuth 2.1 Delegation, RFC 8693 + OpenFGA ReBAC, and Ephemeral X25519 VPC Runners in Go**

- **Target Conferences:** AGNTCon + MCPCon North America 2027 · BSidesSF 2027 · OWASP BASC 2027 · KCD Texas 2027 · Identiverse 2027 · GopherCon 2027
- **Technical Paper:** [`talks/mcp-security-oauth2-pitfalls-2027/paper.md`](https://github.com/sks/sks.github.io/blob/main/talks/mcp-security-oauth2-pitfalls-2027/paper.md)
- **Slide Deck Source (20 slides):** [`talks/mcp-security-oauth2-pitfalls-2027/deck.md`](https://github.com/sks/sks.github.io/blob/main/talks/mcp-security-oauth2-pitfalls-2027/deck.md)
- **Speaker Notes & Multi-Conference CFP Package:** [`speaker-notes.md`](https://github.com/sks/sks.github.io/blob/main/talks/mcp-security-oauth2-pitfalls-2027/speaker-notes.md)
- **Spoken Script / Transcript:** [`transcript.md`](https://github.com/sks/sks.github.io/blob/main/talks/mcp-security-oauth2-pitfalls-2027/transcript.md)
- **Interactive D3 Simulator & Starter Pack:** [MCP Security, OAuth 2.1 & Delegation Starter Pack](/start/mcp-security-oauth2/)
- **Canonical Essays:** [Multi-Tenant MCP Gateway Architecture & OWASP MCP03 Tool Poisoning Quarantine](/blog/multi-tenant-mcp-gateway-architecture-security-go/) · [3-Legged OAuth2 for MCP Servers: 5-State Grant Classifier & Blast-Radius Isolation](/blog/mcp-oauth2-three-legged-pitfalls-blast-radius-go/) · [OAuth 2.0 Token Exchange (RFC 8693) & OpenFGA ReBAC for AI Agents](/blog/oauth2-token-exchange-rfc8693-openfga-ai-agents/) · [Production MCP Transport & VPC Pitfalls: Stateless `2026-07-28` Migration & Ephemeral X25519 Runners](/blog/mcp-stateless-2026-07-28-migration-x25519-vpc-runners-go/)

## Talk H (`preop-checklist-agent-harness-2027`): Treat Every Agent Task Like Surgery

**A Pre-Op Checklist for AI Agent Harnesses: Instrument Checks, Briefs, Fixed Tool Lists, and Debriefs**

- **Format:** 20-minute session (~17 min + Q&A) · 10-minute lightning cut
- **Slide Deck Source (17 slides):** [`talks/preop-checklist-agent-harness-2027/deck.md`](https://github.com/sks/sks.github.io/blob/main/talks/preop-checklist-agent-harness-2027/deck.md)
- **Speaker Notes & CFP Package:** [`speaker-notes.md`](https://github.com/sks/sks.github.io/blob/main/talks/preop-checklist-agent-harness-2027/speaker-notes.md)
- **Spoken Script / Transcript:** [`transcript.md`](https://github.com/sks/sks.github.io/blob/main/talks/preop-checklist-agent-harness-2027/transcript.md)
- **Canonical Essay:** [Treat Every Agent Task Like Surgery: A Pre-Op Checklist for AI Agent Harnesses](/blog/pre-op-checklist-ai-agent-harness/)

Build the deck:

```bash
make talk-preop
# outputs: talks/preop-checklist-agent-harness-2027/exports/deck.pdf and deck.html
```

Build all nine talk decks to PDF and HTML:

```bash
make talks-all
```
