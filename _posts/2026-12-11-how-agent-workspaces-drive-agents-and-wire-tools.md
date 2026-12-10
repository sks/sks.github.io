---
layout: post
title: "How Agent Workspaces Drive Agents and Wire Tools"
date: 2026-12-11 09:00:00 -0800
description: "How seven agent workspaces drive coding agents via ACP, the Claude Agent SDK, Codex app-server and tmux, and how each wires MCP servers and OAuth."
series: "Agent Workspaces"
series_order: 2
tags: [ai-agents, agent-workspaces, mcp, acp, open-source, oauth]
image: /assets/images/og-default.png
permalink: /blog/how-agent-workspaces-drive-agents-and-wire-tools/
faqs:
  - question: "How do agent workspaces control coding agents from other vendors?"
    answer: "Through four surfaces: the Agent Client Protocol (ACP) v1 over stdio or WebSocket, the Claude Agent SDK, the Codex app-server, and in one case typing into the agent's terminal with tmux send-keys."
  - question: "What is the Agent Client Protocol (ACP)?"
    answer: "A JSON-RPC 2.0 protocol between a client and a coding agent. The client opens a session with session/new, sends prompts, receives updates, and answers session/request_permission with options such as allow_once or reject_once."
  - question: "How do agent workspaces give agents MCP servers?"
    answer: "Four ways: writing each agent CLI's own config file, keeping a central list and passing it on ACP session/new, leaving it to the CLI's own settings, or brokering the connection through a proxy that holds the OAuth tokens."
  - question: "Do agent workspaces support MCP OAuth?"
    answer: "Of the seven projects reviewed, two run their own OAuth client for remote MCP servers. One follows RFC 9728, RFC 8414, RFC 7591 and PKCE discovery and pins tool schemas by digest; the other proxies requests so agent processes do not hold the token."
---

**Summary.** The seven open-source agent workspaces profiled in [post 1](/blog/rise-of-the-agent-workspace/) drive other vendors' coding agents through four surfaces: the Agent Client Protocol (ACP) v1, the Claude Agent SDK, the Codex app-server, and plain tmux keystrokes. They agree on those surfaces, but each one gets MCP servers to its agents in its own way, and only two run their own OAuth client for remote MCP servers.

*As of December 2026. Read from each project's default branch on 10 December 2026; links point at the exact commit. Versions: Codeg 0.53.0, Berd 0.6.5, Agent Workspace 0.25.0, Multica 0.14.3, HumanLayer (CLI package 0.40.0), Gas Town main after v1.2.1, OpenBot 0.87.0.*

## Four ways to drive someone else's agent

An agent workspace has to start an agent, send it a prompt, stream back what it does, and answer when it asks for permission. In practice there are four ways to do that.

### ACP v1

The Agent Client Protocol is JSON-RPC 2.0, usually one message per line over the agent's stdin and stdout. The workspace is the client. It calls `initialize`, then `session/new` with a working directory and, optionally, a list of MCP servers. It sends `session/prompt` and receives `session/update` notifications. When the agent wants to do something that needs consent, it sends `session/request_permission` with a list of options, each tagged with a kind: `allow_once`, `allow_always`, `reject_once` or `reject_always`. The client may also offer file system and terminal capabilities so the agent reads and writes through it.

ACP's appeal is reach. One client covers every agent that speaks it, and the list keeps growing: Gemini CLI, OpenCode, Goose, Kimi, Hermes, Cursor and others, plus bridge packages that put Claude Code and Codex behind ACP.

### The Claude Agent SDK

Anthropic's Agent SDK runs Claude Code as a library. The caller passes options such as `permissionMode`, `mcpServers`, `settingSources`, a system prompt, and a `canUseTool` callback that is asked before a tool runs. HumanLayer (SDK 0.3.280), Agent Workspace (0.3.274) and OpenBot (0.3.309) use it. It gives the richest control over Claude Code specifically, including structured approval requests.

### The Codex app-server

Codex ships an `app-server` subcommand, a JSON-RPC server for embedding Codex. A thread is started with an approval policy (for example `untrusted`, `on-request` or `never`), a sandbox mode (`read-only`, `workspace-write` or `danger-full-access`), and, in newer versions, who reviews escalations. Agent Workspace, Multica and OpenBot use it. Agent Workspace sets Codex's `approvalsReviewer` to an automatic reviewer in its default mode.

### tmux

Gas Town takes the most direct route. It starts each agent's normal interactive CLI in a tmux session and types into it with `tmux send-keys`. This needs no protocol support at all, which is why Gas Town can offer thirteen presets with little per-agent code. The trade-off is that the workspace sees a terminal, not structured events, so it relies on the agents' own hooks for anything finer. Gas Town does use ACP in one place: a small ACP proxy in front of the Mayor, its coordinating agent.

### Who uses what

| Project | ACP | Claude Agent SDK | Codex app-server | Other |
| --- | --- | --- | --- | --- |
| Codeg | Yes, Rust `agent-client-protocol` 3.4.0, about 20 agents | No | Via ACP | `codeg-cli` for headless runs |
| Berd | Yes, to Goose over WebSocket, TS SDK 0.19; bridges for Claude Code and Codex | No | Via bridge | |
| Agent Workspace | Hand-written client (OpenCode, Antigravity) | Yes | Yes | |
| Multica | Hand-written client, many agents | No | Yes | Claude Code `stream-json` subprocess |
| HumanLayer | None found | Yes | No | Own agent loops; session plugins for Claude Code, OpenCode, Pi |
| Gas Town | Proxy for the Mayor only | No | No | tmux `send-keys` |
| OpenBot | Yes, TS SDK 1.9.0, about 10 agents | Yes | Yes | |

## Many ACP clients are written by hand

Three projects have no ACP library in their dependencies. Agent Workspace's `acp.ts` states protocol version 1 and implements the client itself. Multica's Go daemon has its own JSON-RPC handling for ACP agents. Gas Town's Mayor proxy is also hand-written Go.

The reasons are practical. ACP is small enough to implement directly, it keeps a project in one language without a new dependency, and agents differ in the details. Multica's source shows why the details matter. Its comments note that one agent's "allow for this session" option and its permanent "always allow" option both carry the ACP kind `allow_always`, because ACP has no session-scoped kind. So Multica recognizes the session-scoped option by its id and refuses to auto-select a permanent grant, which "would outlive the task". Codeg, which uses the Rust SDK, applies the same rule in its headless mode: it chooses by option kind, never by position, and never picks an `*_always` option, because those write a standing rule into the user's own agent settings.

This is careful work, repeated in several places. A shared conformance test for ACP clients would help everyone, and the hand-rolled clients are where differences are most likely to appear.

## Getting MCP servers to the agents

The Model Context Protocol (MCP) is how agents reach tools outside their own process: issue trackers, databases, cloud APIs. Every agent CLI has its own way to configure MCP servers. A workspace that drives ten CLIs must decide whether to manage those servers itself. The seven projects take four approaches.

### 1. Write each CLI's own config file

Codeg can install an MCP server into each agent's native configuration. Its `mcp.rs` knows the paths: `~/.claude.json` and `~/.claude/settings.json` for Claude Code, Codex's `config.toml`, OpenCode's `opencode.json`, `~/.gemini/settings.json`, and Cline's settings file. It also knows the quirks, for example that Codex's TOML has no `type` field and supports only stdio and streamable HTTP. Servers can be found through the official MCP Registry or Smithery. This approach keeps each CLI working on its own, outside the workspace, at the cost of maintaining many file formats.

### 2. Keep a central list and pass it on `session/new`

ACP lets the client pass MCP servers when it opens a session. Multica stores MCP configuration per agent (an `mcp_config` column, with secrets in an encrypted store) and per workspace, and hands the merged list to the agent at launch. Codeg's extensions add their own servers to `session/new`, renaming them if a name clashes so the user's entries are never touched. Berd relies on Goose's "extensions": a global list plus per-session ones, over stdio, streamable HTTP with headers, or SSE.

### 3. Leave it to the CLI

Agent Workspace does not let users configure MCP servers. Agents use whatever their own CLI is set up with; the app adds only its own small tool bridge, which reports MCP protocol 2025-06-18. HumanLayer passes `settingSources: ['user', 'project', 'local']` to the Claude Agent SDK, so Claude Code reads the user's own settings on that host, and adds an in-process MCP server for its own features. Gas Town does not provision MCP servers at all. This is the simplest choice and respects what the user already set up, but the workspace then has no view of which tools an agent can reach.

### 4. Broker the connection and hold the credentials

Two projects go further and stand between the agent and remote MCP servers.

**Multica** has a remote MCP broker in its daemon. An administrator approves specific tools, and each approved tool's input schema is pinned by a SHA-256 digest, so the broker can reject a server that later changes a tool's contract under a running task. Credentials are not sent with the task; the daemon fetches them just in time. Its OAuth client follows the discovery chain in the MCP authorization spec: protected resource metadata (RFC 9728), then authorization server metadata (RFC 8414), dynamic client registration (RFC 7591), and PKCE with S256. Its hand-written remote MCP client speaks protocol versions 2025-03-26 and 2024-11-05.

**OpenBot** keeps a central MCP server list per host in SQLite, controls which agents may use each one, and has a built-in OAuth client with dynamic registration. Agents connect to a local proxy, and the proxy adds the bearer token on the way upstream, so the agent process does not hold the token. The proxy also rewrites the MCP `clientInfo` it sends upstream to name the app and the agent, in the form "<agent> (OpenBot)", so the remote server can see which teammate is calling.

These are the two designs in the set that treat MCP access as something to manage rather than configure. Both still keep that management inside their own product.

## What converged and what did not

**Converged.**

- Driving the vendor's own agent, signed in as the user, rather than calling a model API.
- Three structured surfaces: ACP v1, the Claude Agent SDK and the Codex app-server. Every project except Gas Town uses at least one, and Gas Town uses ACP for its coordinator.
- Careful handling of "always" options, so a workspace does not quietly write lasting grants into a user's agent settings.
- MCP as the tool protocol. Nobody invented a different one.

**Did not converge.**

- **Where MCP configuration lives.** Per-CLI files, a central list, the CLI's own settings, or a broker. A server added in one workspace is invisible to the others.
- **Which MCP protocol version.** The hand-written clients and bridges we read report 2024-11-05, 2025-03-26 and 2025-06-18.
- **Who holds the token.** In most projects the agent CLI holds its own OAuth tokens on the user's machine. In OpenBot the workspace's proxy holds them; in Multica the daemon fetches them per task.
- **How the caller is named.** MCP servers see whatever `clientInfo` the agent sends. Only OpenBot sets it deliberately to name the workspace and the agent.

The four surfaces are close to settled. The tool layer is not. [Post 3](/blog/agent-workspaces-skills-personas-and-permissions/) looks at the layer above tools: skills, personas and permission prompts.

## Sources

- ACP: [agentclientprotocol.com](https://agentclientprotocol.com), protocol v1 schema.
- Codeg: [Cargo.toml](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/src-tauri/Cargo.toml), [cli_run/policy.rs](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/src-tauri/crates/codeg-acp/src/cli_run/policy.rs), [commands/mcp.rs](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/src-tauri/crates/codeg-acp/src/commands/mcp.rs), [acp/ext_launch.rs](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/src-tauri/crates/codeg-acp/src/acp/ext_launch.rs)
- Berd: [package.json](https://github.com/block/berd/blob/77422a95b9b990b9ef9e6978edec3b92842485d4/package.json), [acp-tools.lock.json](https://github.com/block/berd/blob/77422a95b9b990b9ef9e6978edec3b92842485d4/acp-tools.lock.json), [extensions/types.ts](https://github.com/block/berd/blob/77422a95b9b990b9ef9e6978edec3b92842485d4/src/features/extensions/types.ts)
- Agent Workspace: [providers/acp.ts](https://github.com/Flitternie/agent-workspace/blob/277b593466a2cd5428faf27e8f7d1af4835174ef/app/src/main/providers/acp.ts), [providers/acp-mcp.ts](https://github.com/Flitternie/agent-workspace/blob/277b593466a2cd5428faf27e8f7d1af4835174ef/app/src/main/providers/acp-mcp.ts), [providers/codex.ts](https://github.com/Flitternie/agent-workspace/blob/277b593466a2cd5428faf27e8f7d1af4835174ef/app/src/main/providers/codex.ts), [app/package.json](https://github.com/Flitternie/agent-workspace/blob/277b593466a2cd5428faf27e8f7d1af4835174ef/app/package.json)
- Multica: [pkg/agent/claude.go](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/server/pkg/agent/claude.go), [pkg/agent/hermes.go](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/server/pkg/agent/hermes.go), [pkg/remotemcp/oauth.go](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/server/pkg/remotemcp/oauth.go), [pkg/remotemcp/types.go](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/server/pkg/remotemcp/types.go), [pkg/remotemcp/client.go](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/server/pkg/remotemcp/client.go)
- HumanLayer: [claude-sessions/query-options.ts](https://github.com/humanlayer/humanlayer/blob/08f6748f390ce95281da36eb2e568ae04f55b09f/apps/riptide-daemon/src/effects/services/claude-sessions/query-options.ts), [riptide-daemon/package.json](https://github.com/humanlayer/humanlayer/blob/08f6748f390ce95281da36eb2e568ae04f55b09f/apps/riptide-daemon/package.json)
- Gas Town: [internal/tmux/tmux.go](https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/internal/tmux/tmux.go), [internal/acp/proxy.go](https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/internal/acp/proxy.go), [internal/config/agents.go](https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/internal/config/agents.go)
- OpenBot: [package.json](https://github.com/nightly-labs/openbot/blob/cf7209ae1dbfe26161f1c3dc3e453a81a3636f02/package.json), [mcp-oauth-proxy.ts](https://github.com/nightly-labs/openbot/blob/cf7209ae1dbfe26161f1c3dc3e453a81a3636f02/src/backend/mcp-oauth-proxy.ts), [mcp-server-store.ts](https://github.com/nightly-labs/openbot/blob/cf7209ae1dbfe26161f1c3dc3e453a81a3636f02/src/backend/mcp-server-store.ts)
- MCP authorization: [modelcontextprotocol.io specification, authorization](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization); RFC 9728, RFC 8414, RFC 7591.
