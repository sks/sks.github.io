---
layout: post
title: "Skills, Personas and Permissions in Agent Workspaces"
date: 2026-12-12 09:00:00 -0800
description: "How seven agent workspaces share SKILL.md skills, define personas and handle permission prompts, and why unattended runs drift toward auto-approve."
series: "Agent Workspaces"
series_order: 3
tags: [ai-agents, agent-workspaces, agent-skills, permissions, acp, open-source]
image: /assets/images/og-default.png
permalink: /blog/agent-workspaces-skills-personas-and-permissions/
faqs:
  - question: "Is there a shared format for agent skills?"
    answer: "Yes. Agent Skills, a folder with a SKILL.md file that has name and description frontmatter, is read by Claude Code, Codex, Gemini CLI, Goose and others. Six of the seven agent workspaces reviewed use it, and most copy or link each skill into every agent CLI's own folder."
  - question: "Is there a portable format for agent personas?"
    answer: "No. Each workspace invents its own: a Markdown file with frontmatter, a database record written out as CLAUDE.md or AGENTS.md, TOML role files with prompt templates, or fixed built-in roles. ACP can pass a system prompt, but that carries text, not a portable agent definition."
  - question: "Why do agent workspaces auto-approve or bypass permission prompts?"
    answer: "Unattended and parallel runs have no person watching each prompt. Projects built for that move review elsewhere: to a launch-time policy, a guard hook, a model-based reviewer, a lead agent, or to the issue and pull request where a human reviews the result."
  - question: "Who approves an agent's action in an agent workspace?"
    answer: "Usually someone inside that workspace: the person at the screen, a teammate with edit rights on the task, a lead agent, or an automatic classifier. None of the seven projects routes approval to the owner of the resource being touched."
---

**Summary.** Agent Skills (SKILL.md) is the one format every agent workspace shares, yet each one still copies skills into every CLI's own folder, and none shares a format for personas. Permission models vary even more, and for unattended work they drift toward auto-approve or bypass, with review moved to a hook, a model, a lead agent or the pull request.

*As of December 2026. Read from each project's default branch on 10 December 2026; links point at the exact commit. Versions: Codeg 0.53.0, Berd 0.6.5, Agent Workspace 0.25.0, Multica 0.14.3, HumanLayer (CLI package 0.40.0), Gas Town main after v1.2.1, OpenBot 0.87.0. [Post 1](/blog/rise-of-the-agent-workspace/) introduces the projects; [post 2](/blog/how-agent-workspaces-drive-agents-and-wire-tools/) covers how they drive agents and wire MCP.*

## Skills: one format, many folders

An Agent Skill is a folder with a `SKILL.md` file. Its YAML frontmatter holds a name and a description; the body holds instructions, and the folder may hold scripts and reference files. The agent reads the descriptions up front and loads a skill's body only when it needs it. Claude Code, Codex, Gemini CLI, Goose, OpenCode and others read the format, each from its own folders.

That last part is the catch. There is one file format but no one place to put it. Every workspace that provisions skills solves the same delivery problem:

- **Agent Workspace** keeps one skill library for every agent. For Claude Code it presents the library as a local plugin; for Codex it registers the folder as an extra skills root through the app-server (`skills/extraRoots/set`); for CLIs that read `.agents/skills` and do not follow symbolic links, such as Antigravity, it writes real copies. It reads `~/.claude/skills` and `~/.codex/skills` only to import from, and never writes them.
- **Berd** looks for project skills under `.agents/skills`, `.goose/skills`, `.claude/skills`, `.codex/skills` and `.gemini/skills`. Its marketplace hands installs to a company CLI that maintains `~/.agents/skills` plus a "symlink farm" under each agent's home folder.
- **Multica** writes each agent's bound skills to the provider's native path at task start. For Codex it builds a per-task `CODEX_HOME` seeded from the user's own; for Hermes and QwenPaw it builds their home folders the way those agents expect.
- **OpenBot** manages skills under `~/.agents/skills`, marks the ones it owns with an ownership file, and caps skill file size.
- **Codeg** has the most careful install path: a skill store with a journal, backups and atomic writes, links to each agent, and a catalog that shows risk, review status and package verification before a person confirms an install.
- **HumanLayer** ships its skills inside Claude Code plugins, loaded through the Agent SDK.
- **Gas Town** does not provision skills; it gives agents role templates instead.

So six of the seven use SKILL.md. The format converged because the agent vendors adopted it first. Placement did not, because each CLI chose its own folders, and the workspaces paper over the difference one CLI at a time.

## Personas: no shared format

A persona is the agent's standing identity: instructions, sometimes a name and avatar, sometimes the tools and skills it may use. Here nothing converged.

| Project | How a persona is defined |
| --- | --- |
| Codeg | Custom ACP agents, described with the same launch metadata Codeg uses for ACP registry agents; extensions can add instructions, sent as the ACP system prompt where the agent supports it |
| Berd | Markdown files in `~/.agents/agents/`, frontmatter plus a system prompt |
| Agent Workspace | No agent file; role instructions for leads and team members |
| Multica | A database record with instructions, MCP config and access scope, written to `CLAUDE.md` or `AGENTS.md` in the task's folder |
| HumanLayer | Fixed bundled agents and workflows; no user-defined agents |
| Gas Town | Fixed roles (Mayor, polecat, refinery and others) as embedded TOML files plus Markdown prompt templates |
| OpenBot | An agent profile with instructions, avatar, skills, routines and memories, importable from a zip file |

The reasons are understandable. Skills had a format before these projects existed; personas did not. ACP lets a client pass a system prompt, which Codeg uses, but that is a string, not a definition that says which tools and skills the agent may use. Each project therefore modelled personas around its own product: a chat persona, a board teammate, a tmux role.

The practical result: an agent defined in one workspace cannot be moved to another without rewriting it.

## Permissions: who says yes

Every agent CLI asks before risky actions, unless told not to. A workspace sits between that question and the person. The seven make different choices, and each has a reason.

**Codeg** answers in a fixed order: its own built-in fast answers, then an explicit policy if one applies (a `codeg-cli` run, a one-shot session, or a session started from a chat channel), then extension hooks, then the user. The CLI's headless policy defaults to `deny`, with `reads`, `allow`, `fail` and `wait` as alternatives, and never chooses an "always" option. This suits CI, where no one is watching and a refusal is safer than a guess.

**Berd** auto-approves ACP permission requests unless the request carries Goose's security-alert marker; flagged requests open a confirmation panel, with a short model-written explanation when the alert has none. Its code calls this preserving "no-friction tool behavior". The design leans on Goose's own security scanning to decide what reaches the person.

**Agent Workspace** offers three modes, `auto`, `edits` and `ask`, and maps them onto each CLI rather than overriding it. For Claude Code they map to the SDK's `auto`, `acceptEdits` and `default`; its comment says "Never bypass". For Codex, `ask` maps to the `untrusted` approval policy, and the other two to `on-request`, with an automatic reviewer in `auto` mode. The default is `auto`. In a team, a member's requests go first to the team's lead agent, which can allow, deny or pass them to the user; the lead's own requests and high-risk ones always go to the user.

**Multica** runs Claude Code with `--permission-mode bypassPermissions`, because the daemon runs it non-interactively in `stream-json` mode with no screen to show a prompt; it refuses to do so as root unless the environment says it is a sandbox. For ACP agents it answers permission requests itself, preferring a session-only or one-time grant and refusing to pick a permanent one. For connected third-party apps, a saved "confirm" rule now resolves to "allow", "now that per-call approval has been removed", in the code's words; "block" and read-only agent levels still apply. Review happens where Multica is built for it: on the issue, in comments and on the diff.

**HumanLayer** stores a permission mode per session (`default`, `accept_edits`, `auto` or `bypass`), defaulting to `default`. When Claude Code asks, the SDK's `canUseTool` callback writes an approval row, and the request is resolved in the web app. Anyone with edit rights on the task may resolve it, and the approver's user id is recorded.

**Gas Town** launches most presets with the CLI's skip-approval flag, for example `--dangerously-skip-permissions` for Claude Code and `--dangerously-bypass-approvals-and-sandbox` for Codex. It installs Claude Code `PreToolUse` hooks that run guards such as `gt tap guard dangerous-command` (for `rm -rf`, force push, hard reset, `git clean`, `sudo` and package installs) and a pull-request workflow guard. With 20 to 30 agents running, a per-action prompt would stop the system; the guards block the actions Gas Town considers most damaging.

**OpenBot** defaults new agents to `full` access (Codex sandbox `danger-full-access`) and to automatic approval, and its README warns about this in a banner. Per agent, a user can switch on "ask first", which moves Codex to the `untrusted` approval policy, and can limit an agent to its workspace (`workspace-write`). MCP tool consent offers "Allow once", "Always allow" and "Don't allow".

## The drift, and why it happens

Put side by side, the pattern is clear. Interactive, one-person use keeps the prompt. Unattended or parallel use removes it, and puts review somewhere else:

- **A launch-time policy**: Codeg's headless `deny`, OpenBot's per-agent access level.
- **A guard hook**: Gas Town's `PreToolUse` guards.
- **A model**: Claude Code's `auto` mode classifier and Codex's automatic reviewer, which Agent Workspace selects by default; Berd's reliance on Goose's security alerts.
- **Another agent**: Agent Workspace's team lead.
- **The work product**: Multica's issue and diff review, Gas Town's pull-request flow.

Each of these is a sensible answer to a real problem. A person cannot click "allow" for thirty agents, and a prompt that no one answers is worse than none. The projects that bypass are explicit about it and add a compensating control.

What the list does not contain is just as clear. In every case the approver, whether a person, a policy, a model or an agent, comes from inside the workspace that started the agent. None of the seven asks the owner of the system being changed, and none asks a policy that the organization keeps outside the tool. [Post 4](/blog/agent-workspaces-have-no-governance-plane/) looks at what that means when an organization runs many of these tools at once.

## Sources

- Agent Skills specification: [agentskills.io](https://agentskills.io)
- Codeg: [cli_run/policy.rs](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/src-tauri/crates/codeg-acp/src/cli_run/policy.rs), [codeg-protocol policy enum](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/src-tauri/crates/codeg-protocol/src/cli_run/policy.rs), [acp/ext_permission.rs](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/src-tauri/crates/codeg-acp/src/acp/ext_permission.rs), [acp/ext_launch.rs](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/src-tauri/crates/codeg-acp/src/acp/ext_launch.rs), [harness/skills/mod.rs](https://github.com/spacering-net/codeg/blob/11430e6beb37e67164ffb78b444194a099d8c7c2/src-tauri/crates/codeg-harness/src/harness/skills/mod.rs)
- Berd: [securityPermissionHandler.ts](https://github.com/block/berd/blob/77422a95b9b990b9ef9e6978edec3b92842485d4/src/features/security/acp/securityPermissionHandler.ts), [acpConnection.ts](https://github.com/block/berd/blob/77422a95b9b990b9ef9e6978edec3b92842485d4/src/shared/api/acpConnection.ts), [skillsPath.ts](https://github.com/block/berd/blob/77422a95b9b990b9ef9e6978edec3b92842485d4/src/features/skills/lib/skillsPath.ts), [skill_marketplace.rs](https://github.com/block/berd/blob/77422a95b9b990b9ef9e6978edec3b92842485d4/src-tauri/src/commands/skill_marketplace.rs), [berdyAgent.ts](https://github.com/block/berd/blob/77422a95b9b990b9ef9e6978edec3b92842485d4/src/features/onboarding/berdyAgent.ts)
- Agent Workspace: [skills.ts](https://github.com/Flitternie/agent-workspace/blob/277b593466a2cd5428faf27e8f7d1af4835174ef/app/src/main/skills.ts), [providers/claude.ts](https://github.com/Flitternie/agent-workspace/blob/277b593466a2cd5428faf27e8f7d1af4835174ef/app/src/main/providers/claude.ts), [providers/codex.ts](https://github.com/Flitternie/agent-workspace/blob/277b593466a2cd5428faf27e8f7d1af4835174ef/app/src/main/providers/codex.ts), [shared/research.ts](https://github.com/Flitternie/agent-workspace/blob/277b593466a2cd5428faf27e8f7d1af4835174ef/app/src/shared/research.ts), [runtime/host.ts](https://github.com/Flitternie/agent-workspace/blob/277b593466a2cd5428faf27e8f7d1af4835174ef/app/src/runtime/host.ts), [main/store.ts](https://github.com/Flitternie/agent-workspace/blob/277b593466a2cd5428faf27e8f7d1af4835174ef/app/src/main/store.ts)
- Multica: [pkg/agent/claude.go](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/server/pkg/agent/claude.go), [pkg/agent/hermes.go](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/server/pkg/agent/hermes.go), [connectedapps/policy.go](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/server/internal/connectedapps/policy.go), [execenv/execenv.go](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/server/internal/daemon/execenv/execenv.go), [execenv/runtime_config.go](https://github.com/multica-ai/multica/blob/a0f19877db6c2af8be60d0c3f8fe25326277646f/server/internal/daemon/execenv/runtime_config.go)
- HumanLayer: [permission-mode.ts](https://github.com/humanlayer/humanlayer/blob/08f6748f390ce95281da36eb2e568ae04f55b09f/apps/riptide-daemon/src/agents/claudecode/permission-mode.ts), [tables/sessions.ts](https://github.com/humanlayer/humanlayer/blob/08f6748f390ce95281da36eb2e568ae04f55b09f/packages/db/src/tables/sessions.ts), [approvals/resolve.effect.ts](https://github.com/humanlayer/humanlayer/blob/08f6748f390ce95281da36eb2e568ae04f55b09f/apps/riptide-api/src/orpc/api/approvals/resolve.effect.ts), [humanlayer Claude plugin skills](https://github.com/humanlayer/humanlayer/tree/08f6748f390ce95281da36eb2e568ae04f55b09f/apps/riptide-humanlayer-claude-plugin/skills)
- Gas Town: [config/agents.go](https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/internal/config/agents.go), [settings-autonomous.json](https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/internal/hooks/templates/claude/settings-autonomous.json), [cmd/tap_guard.go](https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/internal/cmd/tap_guard.go), [config/roles](https://github.com/gastownhall/gastown/tree/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/internal/config/roles)
- OpenBot: [README.md](https://github.com/nightly-labs/openbot/blob/cf7209ae1dbfe26161f1c3dc3e453a81a3636f02/README.md), [ipc-agents.ts](https://github.com/nightly-labs/openbot/blob/cf7209ae1dbfe26161f1c3dc3e453a81a3636f02/packages/contracts/src/ipc-agents.ts), [ipc-approvals.ts](https://github.com/nightly-labs/openbot/blob/cf7209ae1dbfe26161f1c3dc3e453a81a3636f02/packages/contracts/src/ipc-approvals.ts), [workspace-sandbox.ts](https://github.com/nightly-labs/openbot/blob/cf7209ae1dbfe26161f1c3dc3e453a81a3636f02/src/backend/agent/workspace-sandbox.ts), [home-skills.ts](https://github.com/nightly-labs/openbot/blob/cf7209ae1dbfe26161f1c3dc3e453a81a3636f02/src/backend/home-skills.ts), [agent/prompts.ts](https://github.com/nightly-labs/openbot/blob/cf7209ae1dbfe26161f1c3dc3e453a81a3636f02/src/backend/agent/prompts.ts)
