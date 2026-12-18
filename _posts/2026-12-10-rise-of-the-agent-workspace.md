---
layout: post
title: "The Rise of the Agent Workspace"
seo_title: "Coding Agent Workspaces: 7 Open-Source Projects Compared"
date: 2026-12-10 09:00:00 -0800
description: "Agent workspaces drive Claude Code, Codex, Gemini CLI and more side by side. A fair, sourced look at seven open-source projects as of December 2026."
series: "Agent Workspaces"
series_order: 1
tags: [ai-agents, agent-workspaces, mcp, acp, open-source, coding-agents]
image: /assets/images/og-default.png
permalink: /blog/rise-of-the-agent-workspace/
faqs:
  - question: "What is an agent workspace?"
    answer: "A desktop app, daemon or team board that does not ship its own coding agent. It starts agents you already use, such as Claude Code, Codex, Gemini CLI, OpenCode or Goose, gives each its own folder or git worktree, and shows their conversations, diffs and questions in one place."
  - question: "Why did agent workspaces appear in 2026?"
    answer: "Agents became able to work unattended for long stretches, so people started running several at once. Git worktrees made parallel edits safe, the number of agent vendors grew, and drivers that reuse an existing subscription made it cheap to run many agents side by side."
  - question: "Which open-source agent workspaces exist?"
    answer: "Examples as of December 2026 include Codeg, Berd, Agent Workspace, Multica, HumanLayer, Gas Town and OpenBot. Their licences range from MIT and Apache-2.0 to AGPL-3.0, a source-available licence with hosting limits, and PolyForm Noncommercial."
  - question: "Do agent workspaces replace coding agents?"
    answer: "No. They drive the vendor's own agent CLI, usually signed in as the user. That keeps each agent's strengths, but the workspace also inherits each agent's separate settings for tools, skills, identity and permissions."
---

**Summary.** In 2026 a new kind of tool appeared: desktop apps, daemons and team boards that do not ship their own coding agent, but drive the agents you already use, such as Claude Code, Codex, Gemini CLI, OpenCode and Goose, side by side. This post profiles seven open-source examples, says what each does well, and sets up the questions the rest of this series asks about how they wire tools, share skills and handle permissions.

*As of December 2026. Versions, star counts and file paths were read from each project's default branch on 10 December 2026. Source links point at the exact commit we read.*

## What an agent workspace is

A coding agent is a program that reads a repository, plans, edits files and runs commands. By late 2026 most engineers who use one have access to several: one from their model vendor, one bundled with their editor, and an open-source one or two.

An agent workspace sits one level up. It starts those agents as child processes, gives each its own folder or git worktree, and shows their conversations, diffs and questions in one place. Some are desktop apps for one person. Some are a daemon on a build machine plus a web board for a team. None of the seven projects in this post is mainly a model or an agent loop. Their value is in running other people's agents together.

The common features are easy to list:

- **Many agents, one screen.** Every running agent appears as a card, a tab or a row on a board, with whatever it is waiting on.
- **Isolation by worktree.** Each agent works on its own branch, so parallel edits do not collide.
- **One place to answer questions.** Permission prompts and clarifying questions surface in the workspace instead of in a dozen terminals.
- **Shared context.** Skills, instructions and sometimes memory are delivered to every agent, whatever its vendor.

## Why they appeared in 2026

Four things came together.

**Parallel agents became normal.** Once an agent can work for twenty minutes without help, running one at a time wastes the person's day. The README of Gas Town puts the scale plainly: it aims to make 20 to 30 agents manageable where 4 to 10 had become "chaotic".

**Git worktrees made parallel work safe.** Every project here gives each agent its own worktree or workspace folder. Worktrees are an old git feature, but agents made them a daily tool.

**There are many vendors, and they keep changing.** No single agent is best at everything for long. Agent Workspace's README describes moving an agent to another CLI "when a CLI ships a better model", keeping its conversation. A workspace that drives many agents protects the user from that churn.

**Subscriptions changed the economics.** Several of these tools say they use the plan you already pay for, with no extra API key. They drive the vendor's own CLI, signed in as you, instead of calling a model API directly. That choice shapes everything later in this series: the workspace inherits each CLI's login, settings, tools and permission model.

Most of the seven repositories were created in 2026. GitHub reports creation dates of January (Multica), February (Codeg), August (Berd and OpenBot) and October (Agent Workspace). Gas Town dates from December 2025. HumanLayer's repository is older, from 2024, but its current daemon-and-web-app design is recent.

## Seven projects, in brief

### Codeg (spacering-net/codeg)

Codeg is a desktop app, self-hosted server and mobile client that presents agents as one structured chat rather than a terminal. Its README lists twenty built-in agents plus "any ACP agent". It speaks the Agent Client Protocol through the Rust `agent-client-protocol` crate, version 3.4.0. It also ships `codeg-cli` for scripts and CI, an extension system, and a skill and plugin store that checks risk, review status and package verification before an install. Codeg is well engineered for long-running and headless use: its CLI permission policy refuses by default and never picks an "always" option that would write a lasting rule into the user's agent settings. Version 0.53.0, Apache-2.0, about 4.9k stars.

### Berd (block/berd)

Berd is a Tauri desktop app from a small team at Block. It is a front end for upstream Goose: it runs `goose serve` as a sidecar and talks to it over ACP on a WebSocket, using the TypeScript ACP SDK 0.19. Claude Code and Codex are reached through the published ACP bridge packages. Berd's strength is polish and its "distribution seams": an organization can build its own distribution with managed provider settings and private resources without forking the public source. It renders MCP Apps in chat and keeps personas as Markdown files. The project is open to read and fork, but does not accept outside pull requests; it asks for well-formed issues instead. Version 0.6.5, Apache-2.0, about 1.1k stars.

### Agent Workspace (Flitternie/agent-workspace)

Agent Workspace is a macOS-first Electron app (Windows is experimental) for running Claude Code, Codex, Antigravity and OpenCode as cards on one screen, and as teams with a lead. It drives Claude Code through the Claude Agent SDK, Codex through its app-server, and the other two through a hand-written ACP client. It stands out for its care with permissions and memory: it maps one setting (auto, edits or ask) onto each CLI's own permission system and states that nothing bypasses it, and its shared memory writes only to its own marked section of your files, after a backup. Agents can also run on your own servers over SSH. Version 0.25.0, AGPL-3.0, about 500 stars.

### Multica (multica-ai/multica)

Multica is a team board where agents are assigned issues like teammates. A local daemon runs about thirty agent CLIs, from Claude Code and Codex to Cursor, Copilot, Kiro and many others, and reports back to a shared server. It has the most complete team model of the seven: workspace roles (owner, admin, member, guest), Google and email sign-in, and an activity record that ties each run to an accountable human. It also has the most developed MCP story, with a remote MCP broker, an OAuth client and tool schemas pinned by digest. Version 0.14.3, about 60k stars. Its licence is the "Multica License": Apache-2.0 plus extra conditions that restrict offering it as a hosted service or embedding it in a commercial product without a commercial licence, so it is source-available rather than open source in the OSI sense. Files under `server/ee/` and `packages/ee/` have separate terms.

### HumanLayer (humanlayer/humanlayer)

HumanLayer runs agent sessions on your machines through a daemon, and lets a team steer them from a web and desktop app with tasks, plans and reviews. It drives Claude Code through the Claude Agent SDK, runs its own agent loops, and mirrors sessions you start yourself in Claude Code, OpenCode or Pi through plugins. It has a real organization model (WorkOS sign-in, admins and members, per-task access lists with an operations log) and its approvals are resolved in the web app by anyone with edit rights on the task, with the approver recorded. It does not tag versioned releases on GitHub at present; we read CLI package version 0.40.0. Apache-2.0, about 13k stars.

### Gas Town (gastownhall/gastown)

Gas Town, started by Steve Yegge, is a Go command-line system for coordinating many agents in tmux. A "Mayor" agent coordinates; worker agents called polecats take tasks in their own worktrees; work state lives in a git-backed ledger so it survives restarts. It ships thirteen agent presets, including Claude Code, Codex, Gemini CLI, Cursor, Copilot, Amp and OpenCode. Gas Town is built for unattended scale and is open about it: most presets launch with the CLI's own skip-approval flag, and safety comes from hooks such as a guard that blocks destructive commands, plus per-agent attribution and OpenTelemetry. Latest release v1.2.1 (June 2026), with active work on the main branch since. MIT, about 19k stars.

### OpenBot (nightly-labs/openbot)

OpenBot is a local-first desktop app for "persistent AI teammates", each with its own workspace, conversation, skills, routines and memories. It drives Codex through its app-server, Claude Code through the Claude Agent SDK, and about ten more agents through the TypeScript ACP SDK 1.9.0. Its strengths are breadth and plumbing: a central MCP server list per host, a built-in OAuth client, and a local proxy that adds tokens on the way upstream so agents do not hold them. It also has a team mode over WebRTC. Its README warns plainly that agents run with full access and no per-action confirmation by default. Version 0.87.0 (it ships almost daily), PolyForm Noncommercial 1.0.0 with a CLA; versions up to 0.1.11 remain Apache-2.0. About 16k stars.

## Side by side

| Project | Version (Dec 2026) | Licence | Shape | Main ways it drives agents | Team identity |
| --- | --- | --- | --- | --- | --- |
| Codeg | 0.53.0 | Apache-2.0 | Desktop, server, mobile, CLI | ACP (Rust crate 3.4.0) | Shared access token or identity-aware proxy; one shared workspace |
| Berd | 0.6.5 | Apache-2.0 | Desktop | Goose over ACP (TS SDK 0.19); ACP bridges | None in the public build |
| Agent Workspace | 0.25.0 | AGPL-3.0 | Desktop, SSH hosts | Claude Agent SDK, Codex app-server, hand-written ACP | None (local; phone relay) |
| Multica | 0.14.3 | Multica License (source-available) | Daemon plus team board | Claude Code stream-json, Codex app-server, hand-written ACP | Accounts, workspace roles |
| HumanLayer | CLI 0.40.0 | Apache-2.0 | Daemon plus web and desktop | Claude Agent SDK, own loops, session plugins | Org accounts, task ACLs |
| Gas Town | 1.2.1 | MIT | CLI in tmux | tmux keystrokes; ACP proxy for the Mayor | Per-agent attribution |
| OpenBot | 0.87.0 | PolyForm Noncommercial 1.0.0 | Desktop, hosted server option | Codex app-server, Claude Agent SDK, ACP (TS SDK 1.9.0) | Optional accounts, team roles |

## What they share, and what comes next

Read together, the seven make one design choice the same way: they drive the vendor's own agent rather than replace it. That keeps each agent's strengths and the user's subscription. It also means the workspace inherits each agent's separate configuration for tools, skills, identity and permissions.

The next two posts look at that inheritance in the source code. [Post 2](/blog/how-agent-workspaces-drive-agents-and-wire-tools/) covers how these projects talk to agents (ACP, the Claude Agent SDK, the Codex app-server and tmux) and how they get MCP servers to them. [Post 3](/blog/agent-workspaces-skills-personas-and-permissions/) covers skills, personas and permission models. [Post 4](/blog/agent-workspaces-have-no-governance-plane/) asks what is missing when an organization, not one person, runs many agents across many of these tools.

## Sources

- Codeg README and ACP dependency: [README.md](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/README.md), [src-tauri/Cargo.toml](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/src-tauri/Cargo.toml), [headless policy](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/src-tauri/crates/codeg-acp/src/cli_run/policy.rs)
- Berd: [README.md](https://github.com/block/berd/blob/77422a95b9b990b9ef9e6978edec3b92842485d4/README.md), [CONTRIBUTING.md](https://github.com/block/berd/blob/77422a95b9b990b9ef9e6978edec3b92842485d4/CONTRIBUTING.md), [acp-tools.lock.json](https://github.com/block/berd/blob/77422a95b9b990b9ef9e6978edec3b92842485d4/acp-tools.lock.json)
- Agent Workspace: [README.md](https://github.com/Flitternie/agent-workspace/blob/277b593466a2cd5428faf27e8f7d1af4835174ef/README.md)
- Multica: [README.md](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/README.md), [LICENSE](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/LICENSE), [agent factory](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/server/pkg/agent/agent.go)
- HumanLayer: [README.md](https://github.com/humanlayer/humanlayer/blob/08f6748f390ce95281da36eb2e568ae04f55b09f/README.md), [apps/cli/package.json](https://github.com/humanlayer/humanlayer/blob/08f6748f390ce95281da36eb2e568ae04f55b09f/apps/cli/package.json)
- Gas Town: [README.md](https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/README.md), [agent presets](https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/internal/config/agents.go)
- OpenBot: [README.md](https://github.com/nightly-labs/openbot/blob/cf7209ae1dbfe26161f1c3dc3e453a81a3636f02/README.md), [CHANGELOG.md](https://github.com/nightly-labs/openbot/blob/cf7209ae1dbfe26161f1c3dc3e453a81a3636f02/CHANGELOG.md)
- Release dates, creation dates and star counts: GitHub repository metadata, read 10 December 2026.
