---
layout: post
title: "Agent Workspaces Have No Governance Plane"
date: 2026-12-13 09:00:00 -0800
description: "Agent workspaces govern each run locally, not across a company. What a vendor-neutral governance layer needs: IdP identity, AuthZEN, MCP auth, tracing."
series: "Agent Workspaces"
series_order: 4
tags: [ai-agents, agent-workspaces, mcp, acp, open-source, governance, security]
image: /assets/images/og-governance.png
permalink: /blog/agent-workspaces-have-no-governance-plane/
faqs:
  - question: "What is missing from agent workspaces for enterprise use?"
    answer: "A governance plane across tools. Each workspace has its own approver, identity, policy, credential store and audit log. None ties an agent's action to the company identity provider and to the owner of the resource it touches, and none calls an external policy decision point."
  - question: "Why are permissions switched off in unattended agent runs?"
    answer: "No person is watching each prompt when many agents run in parallel. Projects built for unattended work use bypass or auto-approve modes and add other controls, such as guard hooks, model-based reviewers or review at the issue and pull request."
  - question: "Which open standards apply to governing AI agent tool calls?"
    answer: "MCP authorization (OAuth 2.1 with RFC 9728 protected resource metadata and RFC 8707 resource indicators) for identity at the tool, OpenID AuthZEN Authorization API 1.0 for asking an external policy decision point, and W3C Trace Context with OpenTelemetry for joining audit records across tools."
  - question: "Where could a policy check be added to an existing agent workspace?"
    answer: "The insertion points already exist: ACP permission handlers, the Claude Agent SDK canUseTool callback, Claude Code PreToolUse hooks, Codex approval requests, workspace extension hooks, and MCP proxies or brokers."
---

**Summary.** Each agent workspace governs its own runs well enough for one person or one team, but nothing governs across them: approval, identity, policy, credentials and audit all stop at the edge of each tool. This post draws that conclusion from the first three posts in this series, lists what a vendor-neutral governance layer would need, and ends with open questions rather than answers.

*As of December 2026. This post makes no new claims about the projects; every fact about them comes from [post 1](/blog/rise-of-the-agent-workspace/), [post 2](/blog/how-agent-workspaces-drive-agents-and-wire-tools/) and [post 3](/blog/agent-workspaces-skills-personas-and-permissions/), which link to the source at the commits we read.*

## The setting

The seven projects in this series (Codeg, Berd, Agent Workspace, Multica, HumanLayer, Gas Town and OpenBot) solve a real problem. They let people run many coding agents from many vendors at once. Most of them are thoughtful about safety inside their own scope: Codeg's headless runs refuse by default, Agent Workspace never bypasses a CLI's own permission system, Multica pins remote tool schemas by digest, HumanLayer records who approved each request, Gas Town guards destructive commands, and OpenBot keeps OAuth tokens out of agent processes.

The gap appears one level up. A platform or security team does not run one of these tools. It runs several, chosen by different teams, on laptops and build machines, against the same repositories, cloud accounts and SaaS systems. The questions it has to answer cross tools. Today none of the tools can answer them, because none was designed to.

This is not a criticism of any project. A workspace is built to make agents productive for its users. Governance across many workspaces is a different job, and it is not clear yet who should do it.

## Six gaps

### 1. The approver comes from inside the workspace

When an agent asks to run a command or call a tool, someone or something says yes. Across the seven projects that is the person at the screen, a teammate with edit rights on the task (HumanLayer), a lead agent (Agent Workspace teams), a model-based reviewer (Claude Code's `auto` mode, Codex's automatic reviewer), or a policy set when the agent was launched.

In every case the approver belongs to the workspace that started the agent. If an agent changes a production database schema, the database's owner is not asked. If it opens a pull request against another team's service, that team learns of it at review time, if it reviews at all.

### 2. Permissions are switched off for unattended runs

Unattended work cannot wait for a click, so it does not ask. Gas Town launches most agents with skip-approval flags; Multica runs Claude Code with `bypassPermissions` and maps a saved "confirm" rule for connected apps to "allow"; OpenBot defaults to full access and automatic approval; Berd auto-approves everything except Goose security alerts.

Each project adds a compensating control, and each control is local: a guard hook, a sandbox, a review of the issue or diff. Nothing outside the workspace learns that a risky action happened until its effects show up.

### 3. Identity is per tool, and the call is not tied to a person and a resource

Three projects have real accounts: Multica (email codes and Google sign-in, workspace roles), HumanLayer (WorkOS, org roles, task ACLs) and OpenBot (optional accounts, team roles). Codeg can sit behind an identity-aware proxy for access, but its workspace is shared by everyone who has access. The others have no accounts.

Even where accounts exist, they are that tool's accounts. When an agent calls an MCP server or a cloud API, the server sees the agent CLI's own credential and whatever `clientInfo` it sends. Only OpenBot sets `clientInfo` to name the workspace and the agent, and that is a label, not a verified identity. No tool sends a token that says "this person, through this agent, on behalf of this organization" in a form the resource can check against the company identity provider.

### 4. Policy is written per tool, or not at all

Where policy exists, it lives inside the tool: Codeg's headless policies and extension hooks, Multica's connected-app rules and approved tool lists, Gas Town's guard commands, OpenBot's per-agent access levels. None of the seven calls an external policy decision point before an action.

The insertion points are already there. An ACP client handles `session/request_permission`. The Claude Agent SDK calls `canUseTool`. Claude Code runs `PreToolUse` hooks. The Codex app-server sends approval requests. Codeg has extension permission hooks. Multica and OpenBot run MCP brokers and proxies. Each is a place where a workspace could ask an outside service "may this happen?". None does yet.

### 5. Credentials live on laptops or inside each tool

In most projects the agent CLI holds its own logins and OAuth tokens on the user's machine. OpenBot holds MCP tokens in its own proxy. Multica's daemon fetches remote MCP credentials per task from its own server. These are improvements, but each one is a separate credential store with its own rotation, revocation and scope. A security team that wants to revoke one person's access to one system has to find every tool that holds a copy.

### 6. Audit is per workspace

Some projects keep good records: Multica ties every run to an accountable human, HumanLayer logs ACL changes and records who approved each request, Gas Town attributes each action to an agent and exports OpenTelemetry. But each record lives in its own tool, with its own ids. If an incident review asks "who approved this change, and on whose authority?", the answer may span a laptop app, a team board and a CI job, with no shared key to join them.

## What a governance layer would need

The six gaps point to a layer that sits beside the workspaces, not inside any one of them. Described in vendor-neutral terms, it would need the following. The open standards named here are a reader's checklist, not a design.

- **One identity, from the company's identity provider.** A person signs in once with OpenID Connect, and every tool call carries a short-lived token for that person and that agent. For MCP, the [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization) already defines the pieces: OAuth 2.1, protected resource metadata ([RFC 9728](https://www.rfc-editor.org/rfc/rfc9728)) so a client can discover where to get a token, and resource indicators ([RFC 8707](https://www.rfc-editor.org/rfc/rfc8707)) so a token is valid only for the server it was issued for. Where an agent acts for a person, OAuth token exchange ([RFC 8693](https://www.rfc-editor.org/rfc/rfc8693)) can express "on behalf of".
- **An external decision point.** Before a risky action, the workspace asks a policy service, and the policy is written once for the organization rather than once per tool. The [OpenID AuthZEN Authorization API 1.0](https://openid.net/specs/authorization-api-1_0.html) defines a small request shape (subject, action, resource, context) and a yes-or-no answer, so one decision point can serve many clients. The hooks listed in gap 4 are where a workspace would call it.
- **Approval routed to the resource owner.** When policy says "ask", the request should reach the person or team who owns the system being changed, not only the person who started the agent. That needs an approval record that any workspace can create and any approver can find.
- **Credentials held centrally and issued per call.** Agents should receive narrow, short-lived tokens at the time of use, and revoking a person's access should take effect everywhere at once.
- **Correlated audit.** Every hop, from the workspace to the agent to the MCP server to the cloud API, should carry the same trace. [W3C Trace Context](https://www.w3.org/TR/trace-context/) (`traceparent`) does this for HTTP today, and W3C Baggage can carry non-secret labels such as a session id. [OpenTelemetry's generative AI semantic conventions](https://opentelemetry.io/docs/specs/semconv/gen-ai/) give common attribute names for agent and tool spans; at the time of writing they are still marked as in development.
- **Fail-closed, with honest degradation.** If the decision point is down, risky actions should stop, and the workspace should say why. Read-only actions may continue.

None of this requires a workspace to give up its design. It requires a few standard calls at points the workspaces already have.

## Open questions

We do not think the answers are settled. These are the questions we would most like maintainers, platform teams and security teams to argue about:

1. **Where should the call to a decision point live?** In each workspace, in each agent CLI, in an MCP proxy, or in all three? Actions that never touch MCP, such as shell commands and file edits, only pass through the first two.
2. **How should an unattended run ask a human?** If the resource owner is asleep, should the agent wait, skip the step, or continue under a narrower policy?
3. **Is a model-based reviewer an approver?** Claude Code's `auto` mode and Codex's automatic reviewer make real decisions. Should audit record them as approvals, and under whose authority?
4. **Can personas and permissions travel together?** Skills have a shared format. If an agent definition also declared the tools and skills it may use, a decision point could check against it. Should that be part of an agent definition standard?
5. **Who owns the shared audit record?** The workspace, the identity provider, the observability stack, or something new?
6. **What is the minimum a small team should adopt first?** Per-person tokens at the MCP server may be enough to close most of gap 3. What is the next step after that?

If you maintain one of these projects or run them at scale, we would like to hear where this analysis is wrong.

## Sources

- This series: [post 1](/blog/rise-of-the-agent-workspace/), [post 2](/blog/how-agent-workspaces-drive-agents-and-wire-tools/), [post 3](/blog/agent-workspaces-skills-personas-and-permissions/), with commit-pinned links to each project's source.
- MCP authorization: [modelcontextprotocol.io specification](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization)
- OAuth: [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) (protected resource metadata), [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707) (resource indicators), [RFC 8693](https://www.rfc-editor.org/rfc/rfc8693) (token exchange)
- [OpenID AuthZEN Authorization API 1.0](https://openid.net/specs/authorization-api-1_0.html)
- [W3C Trace Context](https://www.w3.org/TR/trace-context/), [W3C Baggage](https://www.w3.org/TR/baggage/)
- [OpenTelemetry semantic conventions for generative AI](https://opentelemetry.io/docs/specs/semconv/gen-ai/)
- [Agent Client Protocol](https://agentclientprotocol.com)
