---
layout: post
published: false  # draft: remove this line to publish
title: "Switching AI Agent Frameworks: What the Old One Was Quietly Doing for You"
date: 2026-12-25 09:00:00 -0800
description: "Lessons from moving a production Go agent harness to a new framework: hidden tolerances, golden tool contracts, a bridge package, long-session benchmarks and the bugs you inherit."
tags: [ai-agents, go, production, architecture, mcp, debugging]
permalink: /blog/switching-agent-frameworks/
faqs:
  - question: "What breaks when you migrate an AI agent to a different framework?"
    answer: "Mostly things the old framework did without being asked: skipping junk lines from MCP servers, sending OAuth scopes, dropping schema constructs a provider rejects, repairing history. The new framework is not wrong; it just doesn't do them. Write characterization tests against the old stack before you switch."
  - question: "How do you migrate agent tools between frameworks safely?"
    answer: "Freeze the tool contract with golden tests of every tool declaration as the model sees it, keep handler bodies unchanged, and put all old-framework types behind one bridge package with a CI check that fails on old imports anywhere else."
  - question: "How do I benchmark an agent framework migration?"
    answer: "Run long sessions, not single turns. In our migration the two stacks were identical at 300 turns, but at 1,000 turns per-turn latency grew from 28 ms to 108 ms on the new stack, because the session store re-read and decoded every stored event on each turn."
---

**Summary.** We moved a production Go agent harness from one agent framework to another. The new framework was better in most ways, and the migration still introduced regressions, almost all of the same kind: **behavior the old framework provided without anyone asking for it.** This post covers how we found those, the structure that kept the migration reviewable, the long-session benchmark that caught a slowdown a single-turn test missed, and why a migration is the cheapest time to fix bugs you already had.

**Key takeaways**

- **List what the old framework does implicitly** before you delete it, and pin it with tests.
- **Freeze the tool contract.** Golden-test every tool declaration as the model sees it.
- **One bridge package, enforced by CI.** Old types live in exactly one place until the end.
- **Benchmark 1,000 turns, not one.** Per-turn costs that grow with history only show up late.
- **Audit both stacks.** About half the mistakes we found were already there before the migration.
{: .key-takeaways}

## Migration risk lookup {#risk-lookup}

| Area | What quietly changes | Test that catches it |
|---|---|---|
| MCP client | Tolerance for junk on stdout, OAuth details, timeouts | [Characterization tests](#hidden-tolerances) against a misbehaving server |
| Tool schemas | Which constructs are dropped, rewritten or sent verbatim | [Golden declarations](#golden-contract) per provider |
| Session data | Stored format of past conversations | [Legacy corpus](#old-sessions) decoded by the new stack |
| Performance | Per-turn work that scales with history | [1,000-turn benchmark](#long-sessions) |
| Binary | SDK construction and dead-code elimination | [Size budget in CI](/blog/go-binary-size-llm-sdk-dead-code/) |
| Old bugs | Mistakes the old stack also had | [Audit against known bug classes](#audit-both) |

## 1. The old framework had tolerances nobody wrote down {#hidden-tolerances}

Three regressions from our migration, all of the same shape: the old code did something defensive, the new code did the spec-correct thing, and a real server or provider depended on the defensive behavior.

- **Junk on stdout.** Our old MCP client skipped non-JSON lines from stdio servers. The new SDK ends the session on the first one, a [known open issue](https://github.com/modelcontextprotocol/go-sdk/issues/1209). Plenty of real servers print a banner or a log line to stdout.
- **OAuth scope.** The old client sent `scope` when it registered with an authorization server; the new one [did not](https://github.com/modelcontextprotocol/go-sdk/issues/1102), and strict servers answered `invalid_scope`.
- **Schema combinators.** The old schema converter dropped a top-level `anyOf`/`oneOf`. The new path sent it verbatim, which some providers reject for every request in the session (the same class as [this goose issue](https://github.com/aaif-goose/goose/issues/12773)).

None of these was a bug in the new framework. Each was a gap between what the spec says and what production needs, which the old code had filled years earlier and nobody remembered.

**What works.** Before switching, write characterization tests against the *old* stack with deliberately bad inputs: a server that logs to stdout, a strict OAuth server, the ugliest real tool schemas you have, a stream cut mid-tool-call. Then run the same tests against the new stack. Every difference is either a regression or a conscious decision.

## 2. Freeze the tool contract {#golden-contract}

Tools are the part of an agent the model actually sees. If a description, a parameter name or an enum changes during a migration, behavior changes even if every unit test passes.

We kept a golden suite that renders every tool's declaration twice, as the old engine would send it and as the new one does, and requires them to match. Two rules made it hold up:

- **Handler bodies don't change.** A migration PR changes construction and imports, never what a tool does.
- **Adapt mechanics, never expectations.** If an existing test fails, you may change how it gets at the result (a type assertion, a helper name), not what it asserts.

## 3. One bridge, enforced by CI {#bridge}

A large migration can't land in one PR. For weeks, both frameworks are in the build. What kept that manageable:

- **All old-framework types live in one bridge package.** Everything else imports only the new types. Where an exported API still had to hand old types to a package that hadn't moved yet, the bridge converted at that boundary.
- **A CI check fails on any old-framework import outside the bridge.** It starts with an allowlist, which shrinks as packages move.
- **The check has a self-test**: a fixture that imports the old framework must fail. Otherwise a broken check passes silently.
- **The last PR deletes the bridge**, the allowlist, and the old module from `go.mod`.

## 4. Old sessions must still load {#old-sessions}

Users have conversations stored in the old format. Those have to open, resume and compact on the new stack. We generated a corpus of real-shaped legacy sessions (tool calls, tool results, images as data URLs, interrupted runs) from the old code, kept the fixtures after the old code was gone, and decoded them on every test run.

## 5. Benchmark long sessions {#long-sessions}

Our first benchmark was 300 turns of a realistic loop (a tool call plus a 2 KB answer per turn). Both stacks were the same: about 54 ms of CPU per turn and the same peak memory.

At 1,000 turns they weren't:

| | Old stack | New stack |
|---|---|---|
| Per-turn latency, early → late | 34 → 46 ms | 28 → 108 ms |
| CPU per turn | 64 ms | 93 ms |

The new stack started faster and ended almost 2.5x slower. The profile showed work proportional to the whole history on every turn:

- the session store re-read and JSON-decoded every stored event on each model call;
- a privacy filter scanned the full history before each call;
- the tool registry was rebuilt into a new map every turn.

Each one is cheap at turn 10. Each one is O(history) per turn, so O(n²) per session. Caching decoded events and making per-turn work incremental is the fix; the lesson is that **single-turn and short-session benchmarks can't see this.** Agents that run for hours make it visible.

## 6. Watch the binary {#binary}

The new stack's binary was 41% larger. The cause, an SDK constructor building every API service combined with a `reflect` call that disables method elimination, is common enough that it got [its own post](/blog/go-binary-size-llm-sdk-dead-code/).

## 7. Audit both stacks, not just the new one {#audit-both}

We reviewed the migrated harness against about 190 bug classes mined from the public trackers of other agent frameworks (the [usual suspects](/blog/agent-framework-usual-suspects/) post lists the ones that recur). We found the mistake in roughly 30 of them, and **about half were already present before the migration.**

That's the strongest argument for doing the audit during a migration: you're already reading every adapter and every boundary, so fixing an old bug costs little extra. After the migration lands, nobody will read that code that closely again for a long time.

## Checklist {#checklist}

- [ ] Characterization tests against the old stack with bad inputs (stdout noise, strict OAuth, ugly schemas, cut streams).
- [ ] Golden tests of every tool declaration as the model sees it.
- [ ] Handler bodies unchanged; tests adapt mechanics only.
- [ ] Old-framework imports allowed in one bridge package, checked in CI, with a self-test.
- [ ] Legacy session corpus decoded on every test run.
- [ ] A 1,000-turn benchmark, with per-turn latency recorded early and late.
- [ ] A binary-size budget.
- [ ] An audit against known bug classes, covering the old code too.
