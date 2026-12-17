---
layout: post
title: "Your Coding Agent Reads the Rules Every Time. Write Rules Worth Reading."
date: 2026-12-17 16:00:00 -0800
mermaid: true
description: "How to write AGENTS.md files and agent skills that keep code healthy: Go structure, spec-first APIs, small PRs, and lessons from cutting a 144 KB rules file to 17 KB."
tags: [ai-agents, coding-agents, agents-md, context-engineering, go, openapi, code-review]
permalink: /blog/write-engineering-rules-coding-agents-follow/
faqs:
  - question: "What is AGENTS.md?"
    answer: "AGENTS.md is a plain Markdown file at the root of a repository that tells coding agents how to work in it: the commands to run, the rules to follow and the things never to touch. It is an open format read by Codex, Cursor, the GitHub Copilot coding agent, Gemini CLI and others. Folders can have their own AGENTS.md, and the one nearest to the file being edited applies."
  - question: "How long should an AGENTS.md file be?"
    answer: "Short. Codex stops reading the combined root-to-folder chain at 32 KiB by default, and every byte is paid for in tokens on every session. Keep the root file to repo-wide rules, a Boundaries list and a Commands block, and move folder rules into nested AGENTS.md files next to the code."
  - question: "What should go at the top of an agent instruction file?"
    answer: "Two things: a three-tier Boundaries list (always do, ask first, never do) and a Commands block with the exact commands that prove the work is done. Published reviews of thousands of agent files found these two sections do the most to keep an agent inside the lines."
  - question: "What is the difference between AGENTS.md and a skill?"
    answer: "AGENTS.md holds rules that apply all the time. A skill is a folder with a SKILL.md file that holds a workflow for one kind of task, such as designing an API or answering review comments. The agent reads only the skill's name and description up front and loads the full text when the task matches, so skills can be longer without costing tokens on every session."
  - question: "How do I stop rules from silently disappearing when I edit AGENTS.md?"
    answer: "Treat the file like code. Add a CI check that fails if the file is renamed, goes over its size budget, has broken links, or loses a required heading such as Boundaries, Commands or the rule that tests must pass. Review changes to it the same way you review code."
---

**Quick answer.** A coding agent reads your rules file at the start of every session. A new engineer read your wiki once, in their first week. So rules are no longer "documentation". They are input to every change. Keep them short, put **boundaries** and **commands** at the top, give every rule **one owner and one number**, and **check the file in CI** like code. Then write down the handful of engineering habits that matter most: where code lives, how APIs are designed, how tests prove things, and how big a pull request should be.

This post has three parts:

1. **Lessons** from cutting a real 144 KB agent rules file down to 17 KB, and what broke on the way.
2. **The standards worth writing down**: code structure, Go, OpenAPI, testing and PR cadence.
3. **A copy-paste kit**: a starter `AGENTS.md`, two skills and a small CI checker.

Everything here is general. Take it, change the names, and use it in your own repo.

## Why this matters now

Before agents, a bad rule in the wiki cost you a little. Most people never read it.

Now a bad rule gets followed. Every time. By every agent. If your rules file says "use `OldLogger`" and that API was deleted last year, the agent will try to use it, fail, and invent something. If two files give two different limits, the agent picks one, or worse, it "fixes" the conflict by editing your lint config.

The upside is just as big. One clear line like "failed database reads return an error, never an empty list" shows up in hundreds of future changes without anyone saying it in review again.

So the job has changed. Senior engineers used to teach by reviewing code. Now they also teach by **writing instructions that agents load**.

## Part 1: Lessons from cutting a 144 KB rules file

On one repo I work on, the root instruction file had grown for two years. Everyone added a section. Nobody removed one. It reached **143,784 bytes and 2,531 lines**, roughly **36,000 tokens**, loaded on every agent session.

A teammate cut it to about 17 KB. I reviewed the change. The review found more problems than the original file had. Here's what we learned.

### Lesson 1: Size is a budget, not a style choice

36,000 tokens per session is real money, and it pushes the useful parts of your conversation out of the model's attention. Most of it was irrelevant to the file being edited: someone fixing a CSS bug got a tutorial on Go concurrency.

There's also a hard limit. Codex reads `AGENTS.md` from the repo root down to the current folder and **stops at 32 KiB by default** (`project_doc_max_bytes`). Anything after that is cut off. Not summarised. Cut.

**Do this:** set a byte budget for the root file and for each root-to-folder chain, and check it in CI.

### Lesson 2: The file name is case-sensitive

The file was committed as `Agents.md`. On a Mac this works, because the Mac file system ignores case. On Linux, where most cloud agents and CI runners live, a tool looking for `AGENTS.md` finds nothing.

So every Linux-hosted agent got **no rules at all**. That's worse than a long file. And no one noticed, because everyone tested on a laptop.

**Do this:** name it exactly `AGENTS.md`. On macOS, rename in two steps (`git mv Agents.md tmp.md && git mv tmp.md AGENTS.md`) so git records the change. Fail CI on any other spelling.

### Lesson 3: Boundaries and commands go first

GitHub studied more than 2,500 agent files. The good ones share two things near the top:

- A **three-tier boundary list**: what the agent must always do, what it must ask about first, and what it must never do.
- The **exact commands** that prove the work is done, in one block.

Our file had both, sort of. The commands were spread across seven different lines. Some hard limits ("never hand-edit generated code") lived only in a Cursor-only rule file, so other tools never saw them.

**Do this:** put `## Boundaries` and `## Commands` before any other rule. Define "done" as "these commands pass and you pasted the output."

### Lesson 4: Cutting a file drops guardrails

The first slim-down removed three rules that mattered most:

- All tests must pass before merge. CI is the gate.
- Fix a broken build first.
- Don't disable a lint rule without a reason.

They were in a long "Extreme Programming" section that looked like filler. It wasn't. The link checker passed, because all the links still worked. A file can lose every rule and still have valid links.

**Do this:** keep a short list of **required markers**, headings or phrases the root file must contain, and fail CI if any one goes missing. The kit below includes this check.

### Lesson 5: One rule, one number, one owner

After the cut, the root file said "cyclomatic complexity at most 15", which matched the linter config. Five skills said "at most 8". One said "never more than 10".

An agent that sees three numbers will pick one, or it will make them agree by changing the linter config. Neither is what you want.

**Do this:** give every rule one home. Other files link to it instead of restating it. If you want a target and a limit, say both in one sentence: *"CI enforces 15. Aim for 8 on new code."* Then have CI compare the docs to the real config.

### Lesson 6: Use the open format, not a tool's private one

Folder rules had moved into `.cursor/rules/*.mdc` files with glob patterns. That's neat, but only Cursor reads `.mdc`. Every other tool saw only the root summary.

The open format already handles folders: an agent reads the **nearest `AGENTS.md`** to the file it's editing, plus the root.

```mermaid
flowchart LR
  S[Agent edits ui/src/Button.tsx] --> R[Root AGENTS.md<br/>repo-wide rules]
  R --> N{Nearest AGENTS.md<br/>on the path?}
  N -- ui/AGENTS.md --> U[UI rules]
  N -- none --> D[Root only]
```

**Do this:** put folder rules in `api/AGENTS.md`, `migrations/AGENTS.md`, `ui/AGENTS.md` and so on. Keep tool-specific files only for rules that truly cut across folders (like "all `*_test.go` files"), and never put a mandatory rule *only* there.

### Lesson 7: Stale paths are lies the agent believes

The old file pointed to **34 files that no longer existed**. It told engineers to call a logging helper with **zero callers**, while the real one had 647. It routed to **12 skills that didn't exist**.

A human skims past a dead link. An agent goes looking for it, fails, and improvises.

One more trap: the link-check workflow only ran when docs changed. But a PR that *renames a Go file* breaks a doc link too. We removed the path filter so the check runs on every PR.

**Do this:** link-check every `AGENTS.md` and skill on every PR. Prefer linking to a real example file over pasting a code snippet that will rot.

### Lesson 8: Review rules like code

The fixes above came from review: ten inline comments, each with a command to reproduce the problem (`git grep`, `git merge-tree`, a byte count). The author fixed each one, replied with the commit SHA, and resolved the thread.

That's the same loop you use for code. Rules files deserve it, because they **are** code now. They just run on a different machine.

## Part 2: The standards worth writing down

A rules file is only as good as the rules in it. These are the ones that, in my experience, pay back the most when an agent follows them on every change. They're general. Rename things to fit your stack.

### Code structure: entry points adapt, the domain decides

Most messy services have the same disease: business rules leak into HTTP handlers, queue consumers and CLI commands. Then each entry point has its own slightly different copy.

Write the shape down:

- **Entry points adapt.** A handler checks the caller, translates the input, asks the domain, records telemetry and translates the output. That's it.
- **The domain decides.** Rules, ordering, retries, loops and concurrency limits live in domain packages that never import the transport layer.
- **Wiring is just wiring.** `main` builds things and plugs them together. No parsing, no helpers.
- **Behaviour lives on the type it's about.** `order.Validate()` beats `validateOrder(order)`. A loose function that takes one value is a method that hasn't found its type yet.
- **Rules that repeat become data.** Five `checkX` functions with the same shape are a table with one method. Adding a rule means adding a row.
- **Results answer the caller's questions.** If every caller asks "is it allowed? what do I show?", return a value with those methods instead of a tuple plus helpers.

The test I give agents: *can a reader understand this flow by reading one method top to bottom, and do they know where each rule lives?*

### Go conventions that agents get wrong without help

Agents write fluent Go. They also copy whatever pattern is nearest, good or bad. These rules stop the bad ones from spreading:

**1. Interfaces take `(ctx, req)`.** One context, one request struct. Adding a field later doesn't change every caller, and generated fakes record the whole request so tests can assert on it.

```go
type Notifier interface {
    Notify(ctx context.Context, req NotifyRequest) (NotifyResult, error)
}
```

**2. Accept interfaces, return structs.** Constructors take dependencies as interfaces and return the concrete type. Refuse a missing required dependency at startup, not on the first request at 3 a.m.

```go
func NewBilling(store InvoiceStore, notify Notifier) (*Billing, error) {
    if store == nil || notify == nil {
        return nil, errors.New("billing: store and notifier are required")
    }
    return &Billing{store: store, notify: notify}, nil
}
```

**3. Context is not a bag.** The Go docs already say it: use context values only for request-scoped data that crosses API boundaries, not to pass optional parameters. In practice: cancellation, deadlines, trace IDs, log fields and the logged-in user. Everything a function needs to *decide* goes in its request struct. Context values silently vanish when work crosses a queue, a goroutine with a fresh context, or a workflow engine. And a context flag like `skipAuthFromContext(ctx)` is a security bug waiting to happen.

```go
// Good: the entry point reads ambient values once and passes them on.
err := s.domain.Approve(ctx, approval.Request{
    ID:        body.ID,
    SessionID: session.IDFrom(ctx), // read at the edge
    Decision:  body.Decision,
})

// Bad: a deep layer fishes an input out of the context.
sessionID := session.IDFrom(ctx)
```

**4. Early returns, no `else`.** Guard clauses keep the happy path on the left edge.

**5. A complexity cap in CI.** Pick a number (`gocyclo` 15 is reasonable), enforce it on new and changed functions only, and tell the agent how to fix it: guard clauses, a method on the type that decides, or a lookup table instead of a long `switch`.

**6. Errors: wrap, don't log-and-return.** `fmt.Errorf("load invoice %s: %w", id, err)`. Log once, at the edge. And **a failed read is an error**, never `nil, nil` or an empty list with `200 OK`. "The database was down" and "you have no invoices" must look different to the caller.

**7. One way to do the risky things.** One HTTP client factory (timeouts, tracing, retries built in), never `http.DefaultClient`. Config structs loaded in one place, never `os.Getenv` deep in a component. SQL text as compile-time constants with `?` binds, enforced by a lint rule.

**8. Parallel work uses `errgroup`.** `errgroup.WithContext`, shared state behind a mutex or a channel, and run tests with `-race`.

### OpenAPI: the spec comes first

When agents write HTTP handlers freehand, you get five endpoints with five error shapes. Spec-first fixes that.

- **Edit the spec, generate, then implement.** `openapi.yml` → code generator → fill in the generated server interface. Never add a hand-written route for a path the spec owns.
- **Every object has a shape.** `type`, `properties` and a `description` on every request and response. Never a bare `type: object`. An agent can't write a correct client against "some JSON".
- **One error format everywhere.** RFC 9457 Problem Details is a good default: a stable machine-readable code, a fixed human message, and the changing values in a details map.
- **Remember Hyrum's Law.** Once enough people use an API, someone depends on every observable behaviour, including error text and ordering. Be careful what you expose.
- **Rename without breaking.** Add the new name, mark the old one `deprecated: true`, and remove it only in a major version.
- **Validate at the edge.** Check input where it enters. Treat responses from other services as untrusted too. If another service tells you what to delete, delete only the intersection of its answer and what you asked about.

### Tests: proof, not vibes

- **Red, green, refactor.** For a bug, write the test that reproduces it first. A test that passes on the first run proves nothing.
- **Walk the edge-case list** for each changed function: empty, one, max, max+1, malformed input, each dependency failing, context cancelled, concurrent calls, and permission checks for **both allow and deny**.
- **Generated fakes, not hand-written mocks.** They stay in sync with the interface.
- **Benchmarks where cost grows with data.** Parsers, policy checks, query builders, hot middleware. Use `b.ReportAllocs()` and compare before and after with `benchstat`.
- **No silent skips.** `t.Skip` needs a linked ticket in the same line.

### PR cadence: small, honest, gated

Agents can write 2,000 lines in ten minutes. Nobody can review that. Write the cadence down:

- **Size.** About 100 lines is great, 300 is fine for one logical change, and 1,000 means split it. Google's small-CL guide is the classic reference here.
- **Refactors go alone.** A refactor plus a behaviour change is two PRs. Branch refactors from `main`, never from a feature branch.
- **A body that explains thinking**, not just a diff walkthrough: **What**, **Why**, **Alternatives considered**, **Blindspots**, **ELI5** and **Test plan**. "Blindspots" is the most useful heading I've added. It makes the author, human or agent, say what they *didn't* check.
- **Delivery gates.** A short table at the bottom of every PR: diagrams of the flow change, user docs, end-to-end tests, metrics and alerts, and unit tests. Each row is **Done** with a link or **N/A** with a one-line reason. Never blank.
- **Close the review loop.** For every comment: fix it, reply with *what changed* and the commit SHA, then resolve the thread. If you won't fix it, reply with why and leave it open for the reviewer.
- **CI is the gate.** Never call work done on a red build.

### How the agent should behave, not just what it should write

These go in a general skill that applies to every task:

1. **Say your assumptions** before non-trivial work, so the human can correct them early.
2. **Stop when confused.** Name the conflict ("the spec says X, the code does Y") instead of guessing.
3. **Push back** with a concrete cost. A yes-machine is not a teammate.
4. **Prefer boring code.** If 100 lines would do, 1,000 is a failure.
5. **Stay in scope.** Don't "clean up" nearby code, delete comments you don't understand, or add features no one asked for.
6. **Verify with evidence.** Test output, not "this should work".
7. **Feed lessons back.** When a session uncovers a durable gotcha, update the skill or rule so the next session starts smarter.

## Part 3: The copy-paste kit

### A starter `AGENTS.md`

Change the commands and paths. Keep the order.

~~~markdown
# Agent Guide

Short, repo-wide rules. Folder rules live in the nearest nested AGENTS.md.
Workflows live in skills/.

## Boundaries

**Always**
- Run the checks in Commands and paste the output before saying you are done.
- Keep the change inside the task. Put anything else on a separate branch.

**Ask first**
- Adding or upgrading a dependency.
- Editing CI workflows, lint config, the Makefile, or deploy charts.
- A breaking change to the API spec.
- Deleting files or tests you did not create in this task.

**Never**
- Push to main, or merge a PR (including your own).
- Bypass hooks or checks: --no-verify, skipped tests without a ticket,
  lint disables without a reason in the same comment.
- Merge or call work done while tests or CI are failing.
- Edit a migration that is already on main. Add a new one.
- Hand-edit generated code. Regenerate it.
- Commit secrets, .env files, tokens, or customer names.

## Commands

```bash
make generate     # after changing an interface (fakes)
make openapi      # after changing api/openapi.yml
make lint         # linters, including complexity on new code
make test         # unit tests with -race
```

Done means `make lint` and `make test` pass, or CI is green.

## Code structure
- Entry points (HTTP, queue, CLI) adapt input and call the domain. The domain decides.
- Domain packages never import the transport layer. main only wires.
- Put behaviour on the type it is about. Repeated rules become a table.

## Go
- Interface methods take (ctx context.Context, req XRequest).
- Constructors take interfaces, return concrete structs, and reject missing deps.
- Context carries cancellation, deadlines, trace IDs and the caller's identity only.
  Inputs go in the request struct.
- Early returns. No else blocks.
- CI enforces cyclomatic complexity 15 on new code. Aim for 8.
- Wrap errors with %w. Log once at the edge. A failed read returns an error,
  never an empty result.
- Outbound HTTP uses httpclient.New(ctx). Never http.DefaultClient.

## API
- Spec first: edit api/openapi.yml, run make openapi, implement the generated interface.
- Every schema declares type, properties and description.
- Errors use RFC 9457 problem details with a stable code.

## Tests
- Write the failing test first. For a bug, reproduce it first.
- Cover empty, max, malformed, each dependency failing, cancel, and allow and deny.
- Benchmarks for code whose cost grows with data.

## Pull requests
- About 300 changed lines at most. Refactors in their own PR.
- Body: What, Why, Alternatives considered, Blindspots, Test plan.
- Reply to every review comment with the change and commit SHA, then resolve it.
~~~

### A skill for spec-first APIs

Skills follow the open [Agent Skills](https://agentskills.io/specification) format: a folder with a `SKILL.md`. The agent sees only the `name` and `description` until the task matches, so the description should say **when** to use it.

~~~markdown
---
name: spec-first-api
description: Adds or changes an HTTP endpoint by editing the OpenAPI spec first,
  generating code, then implementing. Use when a task adds, removes, or changes
  any request or response field, path, or error.
---

# Spec-first API changes

## Steps
1. State assumptions: which paths change, and is it backward compatible?
2. Edit api/openapi.yml. Every new object has type, properties and description.
   Reuse shared parameters and error schemas.
3. Run `make openapi`. Do not edit generated files.
4. Write a failing test for the new behaviour against the generated interface.
5. Implement in the handler: check caller, translate, call domain, translate back.
   Business rules go in the domain package.
6. Run `make lint && make test` and paste the output.

## Red flags
- A handler route that is not in the spec.
- `type: object` with no properties.
- A renamed field with no deprecated alias.
- Error text built with fmt.Sprintf in the message instead of a details map.
~~~

### A skill for getting a PR ready

~~~markdown
---
name: pr-ready
description: Audits a branch before opening or updating a pull request and writes
  the PR body. Use when the user asks to open, update, or review a PR.
---

# PR ready

## Audit the diff (git diff origin/main)
- Is it one logical change under ~300 lines? If not, propose a split.
- Is any refactor mixed with behaviour? Move it to its own branch from main.
- Does every new field reach every caller, with a test?
- Do permission checks have both allow and deny tests?
- Any new failure path without a metric or log?

## Write the body
What, Why, Alternatives considered, Blindspots, ELI5, Test plan.
Lead with the outcome, not a file-by-file tour.

## Delivery gates
| Gate | Status |
| --- | --- |
| Flow diagrams (before/after) | Done (link) or N/A (reason) |
| User docs | ... |
| End-to-end tests | ... |
| Metrics and alerts | ... |
| Unit tests and benchmarks | ... |

Never leave a row blank. "TODO" is not allowed outside a draft.
~~~

### A CI checker so rules can't rot

About 50 lines of Python. It fails on a wrong file name, a blown budget, a lost guardrail or a dead link.

```python
#!/usr/bin/env python3
"""Fail CI when agent rules drift."""
import pathlib, re, sys

ROOT = pathlib.Path(".")
CHAIN_BUDGET = 32 * 1024  # Codex default project_doc_max_bytes
SKIP = {"node_modules", ".git", "vendor", "worktrees"}
REQUIRED = ["## Boundaries", "## Commands", "Never merge", "Spec first"]
LINK = re.compile(r"\]\(([^)#\s]+)")

def agent_files():
    for p in ROOT.rglob("*.md"):
        if SKIP & set(p.parts):
            continue
        if p.name.lower() == "agents.md":
            yield p

errors = []
for f in agent_files():
    if f.name != "AGENTS.md":
        errors.append(f"{f}: must be named exactly AGENTS.md")
    # Budget: this file plus every AGENTS.md above it.
    chain = sum(
        (d / "AGENTS.md").stat().st_size
        for d in [f.parent, *f.parent.parents]
        if (d / "AGENTS.md").exists()
    )
    if chain > CHAIN_BUDGET:
        errors.append(f"{f}: chain is {chain} B, budget {CHAIN_BUDGET} B")
    for target in LINK.findall(f.read_text()):
        if target.startswith(("http://", "https://", "mailto:")):
            continue
        if not (f.parent / target).exists():
            errors.append(f"{f}: broken link {target}")

root = (ROOT / "AGENTS.md").read_text()
for marker in REQUIRED:
    if marker not in root:
        errors.append(f"AGENTS.md: required rule missing: {marker!r}")

print("\n".join(errors) or "agent docs OK")
sys.exit(1 if errors else 0)
```

Run it on **every** pull request, with no path filter. Extend it to compare numbers in your docs (like the complexity limit) against your real lint config.

## Pointers from around the web

- [AGENTS.md](https://agents.md): the open format, and which tools read it.
- GitHub: [How to write a great agents.md: lessons from over 2,500 repositories](https://github.blog/ai-and-ml/github-copilot/how-to-write-a-great-agents-md-lessons-from-over-2500-repositories/). Commands early, examples over prose, clear boundaries.
- [Agent Skills specification](https://agentskills.io/specification) and Anthropic's [skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices): short descriptions that say when to use the skill, and progressive disclosure for the rest.
- [Cursor rules docs](https://cursor.com/docs/context/rules): how rule files and nested `AGENTS.md` load in Cursor.
- Go: [Effective Go](https://go.dev/doc/effective_go), [Go Code Review Comments](https://go.dev/wiki/CodeReviewComments) and the [`context` package docs](https://pkg.go.dev/context) on what belongs in a context.
- Google's engineering practices: [Small CLs](https://google.github.io/eng-practices/review/developer/small-cls.html) and [the standard of code review](https://google.github.io/eng-practices/review/reviewer/standard.html).
- [Hyrum's Law](https://www.hyrumslaw.com/): why everything you expose becomes a contract.
- [RFC 9457: Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457): one error format for every endpoint.

## A five-minute checklist for your repo

1. Is the root file named exactly `AGENTS.md`?
2. Is it under 32 KiB, together with the deepest nested file?
3. Are **Boundaries** and **Commands** the first two sections?
4. Does every rule have one home, and one number?
5. Does every link in it point to a file that exists today?
6. Does CI fail if a guardrail disappears?
7. Do folder rules live next to the folder, in a format every tool reads?
8. When an agent teaches you something, does it end up in a skill?

If you can say yes to all eight, your agents start every session with the same habits as your best reviewer. That's the point. You're not writing documentation any more. You're writing the first thing every change reads.
