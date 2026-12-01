---
layout: page
title: MCP Security, OAuth 2.1 & Delegation Pitfalls Starter Pack
permalink: /start/mcp-security-oauth2/
description: "Four production guides on securing multi-tenant Model Context Protocol (MCP) gateways in Go: Three-Door trust isolation, OWASP MCP03 tool poisoning quarantine, 3-legged OAuth2 blast-radius isolation, RFC 8693 token exchange with OpenFGA ReBAC, stateless MCP 2026-07-28 migration, and ephemeral X25519 VPC runners."
faqs:
  - question: "Where should I start with Model Context Protocol (MCP) security in production?"
    answer: "Start with Post 1 on the Three-Door MCP Gateway architecture (/mcp, /mcp/gateway, :8084/mcp/internal), meta-tool call_tool unwrapping, and full-tree OWASP MCP03 tool poisoning quarantine. Then read Post 2 on 3-legged OAuth2 grant classification and bad_refresh_token blast-radius isolation, Post 3 on RFC 8693 Token Exchange and OpenFGA ReBAC, and Post 4 on the stateless MCP 2026-07-28 transition and ephemeral X25519 VPC runners."
  - question: "What are the biggest differences between local stdio MCP tutorials and multi-tenant Streamable HTTP MCP gateways?"
    answer: "Local stdio tutorials assume one developer, one local child process, and implicit trust in tool descriptions and environment variables. Multi-tenant Streamable HTTP gateways must isolate container-launch RBAC away from the core LLM worker (enforced via go list -deps), instantiate request-local MCP servers per HTTP frame, quarantine OWASP MCP03 prompt-injection payloads across description/default/enum fields, isolate per-user 3-legged OAuth refresh failures, and bind governance metadata out-of-band in params._meta."
  - question: "How do OpenFGA (ReBAC) and Open Policy Agent (ABAC) work together with OAuth 2.0 Token Exchange (RFC 8693)?"
    answer: "When an agent acts on behalf of a human user (via web chat, a linked Slack @mention, or an offline scheduled cron job), RFC 8693 Token Exchange trades the user's OIDC subject_token and the agent's actor_token for a short-lived Delegated Agent JWT carrying both sub and act.sub. Before any tool runs, OpenFGA verifies the relationship graph (agent act_as user intersected with user can_execute tool in the current channel), and OPA evaluates project-scoped role matrices (input.current_project.role_name), argument guardrails, and HITL approval rules."
  - question: "How does the interactive D3 Trust Factor simulator on this page work?"
    answer: "The simulator models the composite Trust Factor across five independent gates—Caller Origin Weight, Full-Tree Schema & Poisoning Quarantine, Out-of-Band _meta & Live Turn Verification, 5-State 3-Legged OAuth Grant Classification, and RFC 8693 + OpenFGA ∩ OPA Policy Evaluation—letting you toggle live fault and attack scenarios to inspect the resulting blast radius."
---

A practitioner path for platform and security engineers taking **Model Context Protocol (`MCP`)** beyond `localhost` `stdio` into multi-tenant enterprise production in Go.

Architecture in one line: split MCP into **three trust doors** (`/mcp`, `/mcp/gateway`, `:8084/mcp/internal`), quarantine **OWASP MCP03 tool poisoning** with a full-tree pre-pass before any LLM sees the catalog, isolate **3-legged OAuth2 `bad_refresh_token` failures** with a 5-state `Grant` classifier, trade raw user tokens for **RFC 8693 delegated JWTs** checked against **OpenFGA (ReBAC) ∩ Project-Scoped OPA (ABAC)**, and seal private VPC runner credentials with **ephemeral `X25519` (`x25519-aead-v1`)** one-time envelopes.

---

## Interactive D3 Simulator: Multi-Tenant MCP Trust Factor & Blast-Radius Engine

Click through the five scenarios below to compare verified 3-legged OAuth + RFC 8693 execution against `bad_refresh_token` fault isolation, OWASP MCP03 tool-poisoning quarantine, and unattended webhook `call_tool` escape attempts:

<div id="mcp-trust-factor-sim"></div>
<script defer src="/assets/js/mcp-zero-trust-factor-flow.js"></script>

---

## The four posts in reading order

1. **[Multi-Tenant MCP Gateway Architecture in Go: Three-Door Trust Split, Meta-Tool Unwrapping, and OWASP MCP03 Tool Poisoning Quarantine](/blog/multi-tenant-mcp-gateway-architecture-security-go/) (`#90`).**  
   Why monolith workers leak Kubernetes RBAC, enforcing dependency boundaries via `go list -deps`, single-level `ToolCall.Resolve()` meta-tool unwrapping, full-tree `checkNodePoisoning` (`description`, `default`, `enum`) precedence over untyped sibling properties, operator-extensible `MCP_POISONING_DIRECTIVES`, and the `99.9%` `gateway-tool-schema-safety` SLO alert.
2. **[3-Legged OAuth2 for MCP Servers in Go: 5-State Grant Classification, `bad_refresh_token` Blast-Radius Isolation, and Least-Privilege Scopes](/blog/mcp-oauth2-three-legged-pitfalls-blast-radius-go/) (`#91`).**  
   How one user's revoked GitHub refresh token can blind an entire multi-integration SRE agent, the 5-state `delegatedauth.Grant` classifier (`OutcomeAuthorizationRequired` vs. `OutcomeResolverFailed`), why personal OAuth consent must never trip org-wide `sidecarCredentialPark`, principal-scoped surface caching, Vault-owned `OAuthScope[]` subset pickers, and OAuth 2.1 RFC 8707 / RFC 9728 / RFC 9207 / CIMD.
3. **[OAuth 2.0 Token Exchange (RFC 8693) and OpenFGA ReBAC for AI Agents: Slack Identity Bridging and Offline Cron Delegation in Go](/blog/oauth2-token-exchange-rfc8693-openfga-ai-agents/) (`#92`).**  
   Defeating OWASP LLM06 (Excessive Agency) by trading user tokens for scoped `act` JWTs, combining CNCF OpenFGA relationship checks (`agent act_as user ∩ user can_execute tool`) with project-scoped OPA ABAC role matrices (`input.current_project.role_name`), statically banning `http.send` / `net.lookup_ip_addr` / `opa.runtime` in Rego, and bridging Slack `@mentions` and scheduled 8 AM cron workflows.
4. **[Production MCP Transport & VPC Pitfalls in Go: Stateless `2026-07-28` Migration, Dynamic STS Churn Storms, Out-of-Band `_meta` Governance, and Ephemeral X25519 Runners](/blog/mcp-stateless-2026-07-28-migration-x25519-vpc-runners-go/) (`#93`).**  
   Client-first dual-era MCP `2026-07-28` negotiation (`modelcontextprotocol/go-sdk` v1.7+), stopping dynamic AWS STS credential churn storms across gateway replicas with in-process bind snapshots and 30-second launch pins, out-of-band `params._meta` governance verification against live DB turns, and zero-inbound customer VPC execution with ephemeral `X25519` (`x25519-aead-v1`) one-time sealed secrets.

---

## Related packs & security deep dives

- **Guardrails & Policy-as-Code:** [AI agent guardrails with OPA starter pack](/start/opa-policies/) · [Why Regex Guardrails Fail: AST-Based Shell Severity (`mvdan/sh`) and 5-Tier Tool Approvals in Go](/blog/ast-shell-severity-five-tier-tool-approvals-go/)
- **Cryptography & Cloud Trust Boundaries:** [Why `gocloud.dev/secrets` (`Keeper`) Is the Wrong Abstraction for Database Envelope Encryption in Go](/blog/gocloud-secrets-keeper-vs-database-envelope-encryption-go/) · [Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)](/blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/) · [GitHub OIDC `job_workflow_ref` & Terraform State Guardrails](/blog/github-actions-oidc-job-workflow-ref-terraform-state-blast-radius/)
- **Series Hub:** [Building an Enterprise AI Agent Platform in Go](/series/enterprise-ai-agents-go/)

{% include subscribe.html %}
