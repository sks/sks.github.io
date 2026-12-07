---
marp: true
theme: production-notes
title: "Treat Every Agent Task Like Surgery: A Pre-Op Checklist for AI Agent Harnesses"
description: "What the WHO Surgical Safety Checklist teaches about preparing an LLM before it runs: check the tools, brief the model, keep the tool list fixed, count afterwards. With prior art and a Go implementation in Genie."
size: 16:9
paginate: true
footer: 'Sabith K Soopy · productionnotes.dev · brew install stackgenhq/homebrew-stackgen/genie'
---

<!-- _class: title-slide -->

# Treat Every Agent Task Like Surgery

## A Pre-Op Checklist for AI Agent Harnesses

Sabith K Soopy · Founding Principal Engineer, StackGen

<!-- SPEAKER 0:40 — Open with the question: who here has watched an agent spend ten minutes on a tool that was broken before the task even started? -->

---

## Surgeons don't find a broken instrument after the first incision

- **2008:** the WHO introduced a 19-item Surgical Safety Checklist
- Three pauses: **sign-in**, **time-out**, **sign-out**
- Across 8 hospitals: major complications fell by about **a third**, and deaths nearly **halved**
  *(Haynes et al., NEJM 2009)*

The surgeons didn't get better. **The team stopped letting avoidable surprises reach the table.**

<!-- SPEAKER 1:00 — The point is not medicine. It's that a cheap, boring ritual before the work beat skill improvements during the work. -->

---

## The analogy

| Operating room | Agent harness |
|---|---|
| Patient + procedure | The user's task |
| **Surgeon** | **The model** (inference provider) |
| Instrument tray | The tool list sent with the request |
| Scrub nurse | The harness: assembles, checks, hands over |
| Briefing | System prompt + injected context |

The surgeon is skilled. **The harness decides whether the surgeon is set up to succeed.**

<!-- SPEAKER 1:00 — Map each row. Emphasize: we usually blame the surgeon (model) for what the nurse (harness) got wrong. -->

---

## Harness choice ≈ model choice

- *How good is your harness?* (ICML 2026): on Terminal-Bench 2.0, choosing the **best harness** gains about as much as choosing the **best model**
- Same model, different scaffolding, very different scores
- We ran Genie alongside OpenHands, Goose and Pi on the **same model**

**What went wrong was rarely the model's reasoning.**

<!-- SPEAKER 0:50 — Set up the war stories. These came out of our multi-harness Terminal-Bench run. -->

---

## War story 1: the tool that ate the budget

- `run_shell` ran a pipeline; on timeout the harness killed **the shell**, not its children
- Child processes kept the output pipe open
- One call ran past its 10-minute timeout and burned **the entire 900s task budget**

The model never got a second chance. **An instrument failed mid-operation.**

<!-- SPEAKER 1:00 — Fix: process groups, kill the group, bounded pipe drain, 256 KiB output cap. But the lesson: the tray wasn't checked for this failure mode. -->

---

## War story 2: the integration that silently vanished

- An MCP server failed to connect, so the harness **skipped it quietly**
- Its tools just weren't in the list, and **nobody told the model**
- Task: *"check the open PRs"*. The model:
  1. `search_tools` → nothing
  2. `call_tool` → not found
  3. improvises… or **summarizes work it never did**

<!-- SPEAKER 1:10 — This is the one that scares me. A missing instrument the surgeon didn't know was missing turns into a fabricated report. -->

---

## What the research already says

| Checklist step | Prior work |
|---|---|
| Brief the whole operation | **ReWOO** (2023), **LLMCompiler** (ICML'24): plan first, then execute |
| Pick instruments per patient | **ToolLLM** retriever, **RAG-MCP** (2025): retrieve tool schemas first |
| Don't change the tray | **Manus** context engineering: *mask, don't remove* |
| Core tray + fetch on request | **Anthropic tool search** / `defer_loading` |
| Instruments built for the operator | **SWE-agent ACI**, OpenHands |
| Lock the plan before untrusted input | **CaMeL**, *Design Patterns for Securing LLM Agents* |

No one has applied the surgical checklist itself, as far as I can find.

<!-- SPEAKER 1:30 — Walk the table quickly. The surgical framing is new; each step already has a paper behind it. -->

---

## The counter-argument: don't put every instrument on the tray

- **MCP-Zero** (2025): let the agent request tools on demand, which saves a lot of tokens over catalogs of thousands
- **RAG-MCP:** baseline tool-selection accuracy *drops* as the prompt holds more tools
- Anthropic's advice: keep **3–5 tools** always loaded and defer the rest

> **Synthesis:** a *checked core tray*, laid out upfront, kept fixed for the run, **with one approved way to request more**.

<!-- SPEAKER 1:00 — Resolve the tension. "Everything upfront" is wrong at scale. "Everything on demand" leaves the model guessing. Do both, deliberately. -->

---

## Why "kept fixed" matters: the KV cache

Prompt prefix, matched **left to right**:

`[ Tool schemas ] → [ System prompt ] → [ Turn 1 … N-1 ] → [ Turn N ]`

- Change the tools → **every later block** misses the cache
- Earlier turns now reference tools that **no longer exist**
- Manus: KV-cache hit rate is *the* production metric for agents

**Swapping instruments mid-operation costs money and confuses the surgeon.**

<!-- SPEAKER 1:00 — Tie to cost. Removing 3k tokens of unused schemas can cost 40k tokens of cache. -->

---

## The checklist, mapped to a harness

| Pause | Agent harness |
|---|---|
| **Sign-in**: equipment checked | **Instrument check**: integrations up, tokens valid, sandbox alive |
| **Time-out**: the team confirms plan and risks | **Brief**: goal, tools on the tray, tools *not* available, stop rule, definition of done |
| *During*: the tray doesn't change | **Fixed tool list**: mask, don't remove |
| **Sign-out**: count the instruments | **Debrief**: kit misses → a better tray next time |

<!-- SPEAKER 1:10 — This is the slide to photograph. Four pauses, four harness responsibilities. -->

---

## Audit: where our harness (Genie) stood

✅ **Tools chosen upfront**: pinned + discovery + top-K semantic matches, once per run
✅ **Fixed tool list** in Simple mode and on cache-capable providers
✅ **Approved way to request more**: `search_tools` / `call_tool` without changing the list
⚠️ Plan mode re-filters tools each iteration
❌ **No instrument check**: failed MCP servers dropped silently
❌ **No brief about what's missing**

<!-- SPEAKER 1:00 — Better than expected. The gaps were exactly the war stories. -->

---

## What we shipped: 1. tools report their own readiness

```go
// Optional: providers that know when a source is down.
type ReadinessReporter interface {
    UnavailableSources(ctx context.Context,
        req ReadinessRequest) []UnavailableSource
}
```

- The registry aggregates reports: **sorted, de-duplicated, deterministic**
- MCP client: reports servers whose listing failed within the failure TTL
- **The listing is the probe**, so the check adds no network calls and no latency

<!-- SPEAKER 1:10 — Key design choice: we already list the catalog every turn. Don't add a second round-trip; read the result of the first. -->

---

## What we shipped: 2. the brief

```text
## Pre-flight check: unavailable integrations
These tool sources failed their readiness check before this
task started. Their tools are not available in this run:
- mcp server `github`: could not connect or list tools
Plan with the tools you have. Do not search for or call tools
from these sources. If the task needs one of them, complete
what you can and state which integration was unavailable.
Never claim an action through an unavailable integration succeeded.
```

<!-- SPEAKER 1:00 — Read the last line aloud. That sentence turns a fabrication risk into a plain statement of what's missing. -->

---

## Three properties that matter more than the text

1. **Zero cost when healthy**: no message when nothing is down
2. **Rendered once per turn**: identical bytes on every call, so it joins the cached prefix
3. **Secret-free**: a fixed reason phrase, never raw dial errors (which carry URLs and tokens)

Injected **before** the mode branch → Simple, Hybrid and Plan modes all get it.

<!-- SPEAKER 0:50 — Each of these is a production lesson. A brief on every run is a tax on every run. -->

---

## What's next

- **Mask, don't remove, everywhere**: budget-exhausted tools stay listed and return "not now, use X"
- **Sign-out**: record *kit misses* (tools fetched via `call_tool` that weren't on the tray) and keep a **tray template per task category**
- **Deeper checks**: OAuth token validity, sandbox liveness, required binaries, run in parallel with a total limit of about 3s and cached
- **Measure**: success rate, kit-miss rate, mid-run tool failures, cache hit rate, time to first tool call

<!-- SPEAKER 1:00 — Be honest: the brief shipped; the benchmark re-run is next. No numbers claimed yet. -->

---

## The index-card checklist

- ☐ **Before the first call**, check every integration you'll offer (reuse the listing you already do)
- ☐ Lay out a **core tray** sized to the task + **one way to fetch more**
- ☐ **Brief the model** on what's missing and what to do; no secrets in reasons
- ☐ **Freeze the tray** for the run: mask, don't remove
- ☐ Set a **stop rule and definition of done** *before* starting
- ☐ **Count the instruments after**: kit misses build the next tray

<!-- SPEAKER 1:00 — Leave this up during Q&A. -->

---

<!-- _class: title-slide -->

# Most of it is plumbing.

## Surgeons didn't get safer by becoming better surgeons.

**Essay:** productionnotes.dev/blog/pre-op-checklist-ai-agent-harness
**Install:** `brew install stackgenhq/homebrew-stackgen/genie`

<!-- SPEAKER 0:30 — Close. Thank the audience; take questions. -->
