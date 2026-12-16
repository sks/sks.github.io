---
layout: post
published: false  # draft: remove this line to publish
title: "When a Tool Returns 400 KB: How 10 Agent Harnesses Handle Large Tool Output"
date: 2026-12-24 09:00:00 -0800
description: "How Claude Code, Codex, ADK, OpenHands, deepagents, SWE-agent, goose, Cline and Roo cut, spill and page big tool results, and eight rules that keep agents out of jq-guessing loops."
tags: [ai-agents, context-engineering, tokenomics, production, debugging, llm]
permalink: /blog/large-tool-output-agent-harnesses/
faqs:
  - question: "How should an AI agent handle a tool result that is too large for the context window?"
    answer: "Keep a recoverable copy of the full result, show the model a head and tail preview, and tell it exactly how to read the rest using a tool that is guaranteed to be available in that run. The reader tool must cap its own output and return a next-offset cursor."
  - question: "Why does my agent keep calling jq or grep on the same spilled file?"
    answer: "Usually because it cannot see the shape of the data that was cut, or because the retrieval hint names a tool it cannot call. Describe the JSON shape (paths, types, array lengths) next to the preview, and check that every tool named in a hint is in the tool list."
  - question: "Why does paging a large JSON result with offset and limit return everything?"
    answer: "Minified JSON is one line. A line-based reader with offset 0 and limit 100 returns the whole payload. Cap bytes per line and per response, or store an indented copy so line paging works."
  - question: "Should I summarize large tool results with an LLM?"
    answer: "Rarely. It costs a model call per result and loses detail the agent may need. Summarization is for conversation history; for single results, structured truncation plus a recoverable copy works better."
---

**Summary.** Every agent eventually runs a tool that returns more than fits: a 400 KB log query, a 10 MB file read, a metrics dump. We read the source of ten agent harnesses to see how each one cuts, stores and pages large tool output. The approaches that work share one property: **they tell the model exactly how to get the rest, through a tool that is guaranteed to exist.** The ones that fail send the model on a guessing loop. This post compares them and turns the findings into eight rules.

*Read at pinned commits in December 2026. Thresholds change between releases; follow the links for the current values.*

**Key takeaways**

- **Spill, don't discard.** Keep the full result somewhere the agent can read it again.
- **A hint must name a tool the model can call in this run.** This is the most common bug we found, in several harnesses and in our own.
- **The reader must cap itself.** Minified JSON is one line; "first 100 lines" can be the whole 400 KB.
- **Nobody describes the shape of truncated JSON.** That is the gap that causes most `jq` guessing.
{: .key-takeaways}

## Symptom lookup {#symptom-lookup}

| You see | Rule to check |
|---|---|
| The agent re-runs an expensive query because the result was cut | [1. Spill, don't discard](#r1-spill) |
| The agent calls a tool that doesn't exist, or says it can't read the rest | [2. Hints name callable tools](#r2-callable-hint) |
| One "read more" call puts the whole payload back into context | [3. Readers cap themselves](#r3-reader-caps) |
| The agent pages past the end, or re-reads the same range | [4. Cursors and past-end signals](#r4-cursor) |
| Dozens of `jq`/`grep` calls guessing at field names | [5. Keep JSON valid and describe its shape](#r5-shape) |
| Memory or disk grows over a long session | [6. Bound the store](#r6-bound) |
| The error message at the end of a log never reaches the model | [7. Keep the tail](#r7-tail) |
| The same retrieval call repeats five times | [8. Detect retrieval loops](#r8-loops) |

## How ten harnesses do it

| Harness | Where the rest goes | How the model gets it back |
|---|---|---|
| Claude Code | A file in the session's tool-results folder, with a [1 GB cap](https://github.com/anthropics/claude-code/blob/7302287551f93f22cc394d029e6f01dbdff4a713/CHANGELOG.md#L7140) | A path; the model uses Read or Grep |
| Codex CLI | Discarded after a [50/50 middle cut](https://github.com/openai/codex/blob/5c2825613804b61f67e5833f94760f87b65fee41/codex-rs/utils/string/src/truncate.rs#L28-L40) | Re-run a narrower command |
| Google ADK | Nowhere by default; tools may save artifacts | [`load_artifacts`](https://github.com/google/adk-go/blob/2163498b80d35af108d63646a0229336670b8453/tool/loadartifactstool/load_artifacts_tool.go#L84-L127) loads the whole artifact |
| OpenHands | A hash-named file for terminal and browser output | "Use other tools", plus a line number |
| deepagents | `/large_tool_results/{id}` | `read_file`, which it [refuses to start without](https://github.com/langchain-ai/deepagents/blob/968920ac048c4c1dee907861e53d6be3058f7236/libs/deepagents/deepagents/middleware/filesystem.py#L2096-L2098) |
| SWE-agent | Discarded after a head cut | `head`, `tail`, `grep` |
| Aider | Nothing is cut; it asks the user | n/a |
| goose | A temp file; shell output uses [eight rotating slots](https://github.com/block/goose/blob/15cda932133cdb79b3f2212f840b58e6d17bae11/crates/goose/src/agents/platform_extensions/developer/shell.rs#L330-L338) | `head`, `tail`, `sed -n` |
| Cline | An in-memory cache, with JSON [re-serialized as YAML](https://github.com/cline/cline/blob/df56020eed56a6f375e39f04746968d41d0b4df6/sdk/packages/core/src/session/services/tool-result-cache.ts#L150-L162) so lines page | `read_files` on the cache URI |
| Roo Code | A `cmd-<timestamp>.txt` file | A dedicated [`read_command_output`](https://github.com/RooCodeInc/Roo-Code/blob/b867ec9145750d0ae1ff7f02d35406e9bf2a0b16/src/core/tools/ReadCommandOutputTool.ts#L9-L20) with a byte cursor and search |

None of these is "wrong" for its context. A coding agent with a shell can afford to discard output and re-run `grep`. An agent calling a slow, paid observability API cannot.

## Eight rules that work

### 1. Spill, don't discard {#r1-spill}

If the tool is cheap and deterministic, a middle cut with no recovery is fine: the model re-runs it narrower. For anything slow, paid, rate-limited or non-deterministic (log queries, metrics, search APIs), keep the full result. Otherwise the agent's only option is to run the query again, often with the same arguments.

### 2. A hint must name a tool the model can call in this run {#r2-callable-hint}

The preview usually ends with "read more with X". The most common bug in the survey is that X is missing, wrong, or not in the tool list for this run:

- Claude Code fixed a hint that told the model to [page one-line JSON with Read's offset and limit](https://github.com/anthropics/claude-code/blob/7302287551f93f22cc394d029e6f01dbdff4a713/CHANGELOG.md#L5495), which cannot split one long line.
- SWE-agent's file-map hint has a typo in the [editor tool's name](https://github.com/SWE-agent/SWE-agent/blob/3ea751c087f32b16e039a2233dd6eefecef325d5/tools/edit_anthropic/bin/str_replace_editor#L506).
- deepagents suggests `jq` via `execute` [even when `execute` was removed](https://github.com/langchain-ai/deepagents/blob/968920ac048c4c1dee907861e53d6be3058f7236/libs/deepagents/deepagents/middleware/filesystem.py#L1195-L1201).
- We had it ourselves twice: once when a tool server's own spill hint named a tool our policy denied, and once when one run mode shaped results but did not list the recovery tools.

**Fix.** Make one predicate decide both "results get a recovery hint" and "recovery tools are listed", and fail closed: if the tool isn't listed, say the content is not recoverable rather than naming it. deepagents' startup check (refuse to run if `read_file` is missing) is the cheapest version.

### 3. The reader must cap its own output {#r3-reader-caps}

Retrieval tools are usually exempt from truncation, so they must bound themselves. Clamp `limit`, cap bytes per response, and cap bytes per line: minified JSON or a log with `\r` progress bars is a single line, and "lines 0–100" returns all of it. Cline, Roo and deepagents cap lines at 1,000–2,000 characters. Cline's alternative is clever: it stores JSON as YAML so line paging follows the structure.

### 4. Give a cursor and a past-end signal {#r4-cursor}

Return the next offset explicitly (Roo's `read_file` prints the next `offset=` to use), and when the offset is past the end say so, instead of returning empty content. An empty result reads to a model like "try again".

### 5. Keep JSON valid when you cut it, and describe its shape {#r5-shape}

Byte cuts leave half an object, which the model then can't query. Row-level truncation keeps it valid: ADK's BigQuery tools drop rows and set [`result_is_likely_truncated`](https://github.com/google/adk-go/blob/2163498b80d35af108d63646a0229336670b8453/tool/bigquerytoolset/config.go#L82-L86).

The step **none of the ten harnesses takes** is describing what was cut. A few hundred bytes of shape summary next to the preview answers the question the model otherwise spends a dozen `jq` calls on:

```text
shape: object
  .results            array[812] of object{metric, values}
  .results[].metric   object keys: __name__, job, instance, pod (+4)
  .output             string containing JSON
```

Point out JSON-inside-a-string explicitly; it's common in MCP results and opaque to byte-level previews.

### 6. Bound the store by bytes and age {#r6-bound}

A spill store bounded only by entry count is unbounded: one entry can be a 10 MB file read. Claude Code caps saved results at 1 GB; Cline caps its cache at 16 MiB and evicts entries idle for five turns. Bound by bytes, evict by bytes, and when a handle has expired, say so with a warning not to repeat side-effecting calls (Cline's wording does this well).

### 7. Keep the tail, not just the head {#r7-tail}

Head-only truncation (SWE-agent, ADK's Python shell tool, LangChain's shell tool) drops the part of a log where failures usually are. Claude Code keeps 5k of head and 5k of tail for errors; Cline keeps both edges. Head + tail is the safer default.

### 8. Detect retrieval loops {#r8-loops}

Cline warns on the third identical call and stops at the fifth; Roo stops at three. Count retrieval calls like any other tool call, and treat "same handle, same offset" as identical.

## What we would not copy

- **A middle cut with no recovery** for expensive tools. It saves tokens by spending API calls.
- **Rotating file slots.** An old path silently points at newer output.
- **Re-read stubs** ("file unchanged since your last read"). Claude Code [added and later removed them](https://github.com/anthropics/claude-code/blob/7302287551f93f22cc394d029e6f01dbdff4a713/CHANGELOG.md#L3730).
- **Summarizing each tool result with an LLM.** A model call per result, and the detail the agent needed is the first thing a summary drops.

## Checklist {#checklist}

- [ ] Every hint names a tool, and a startup or per-run check confirms it is listed.
- [ ] Retrieval caps bytes per response and per line, and clamps `limit`.
- [ ] Paging returns a next offset and a past-end message.
- [ ] JSON is cut by rows or subtrees, never mid-object, with a marker saying how many were kept.
- [ ] The preview includes a shape summary for JSON.
- [ ] The spill store has a byte budget and an idle timeout.
- [ ] Previews keep the tail.
- [ ] Identical retrieval calls count toward the loop guard.
- [ ] Test: one-line 400 KB JSON, "read lines 0–100". It must not return 400 KB.

Related: [The usual suspects: 15 bugs that keep showing up in agent frameworks](/blog/agent-framework-usual-suspects/) and [prompt caching for beginners](/blog/prompt-caching-for-beginners/), since every byte you keep in context is re-sent on every turn.
