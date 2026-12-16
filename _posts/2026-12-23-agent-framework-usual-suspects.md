---
layout: post
published: false  # draft: remove this line to publish
title: "The Usual Suspects: 15 Bugs That Keep Showing Up in AI Agent Frameworks"
date: 2026-12-23 09:00:00 -0800
description: "15 bug classes that recur across agent frameworks, MCP SDKs and coding agents: the symptom, the cause, real upstream issues and the fix. Includes a symptom lookup table."
tags: [ai-agents, mcp, security, production, debugging, llm]
permalink: /blog/agent-framework-usual-suspects/
faqs:
  - question: "What are the most common bugs in AI agent frameworks?"
    answer: "The ones that recur across many projects are: truncated streams treated as success, thinking or reasoning blocks replayed in the wrong shape, orphan tool calls left in history after an interrupt, tool schemas a provider rejects, MCP result and lifecycle mistakes, dropped cache and usage tokens, prompt-cache breakers, compaction that skips redaction, shell approval bypasses, path confinement by string matching, SSRF filter bypasses, unauthenticated local servers, media type and size mistakes, and orphan child processes."
  - question: "Why does my agent get a 400 error from the model provider on the second turn?"
    answer: "Usually the history you send back is not valid for that provider: a tool call with no result after a cancel, an empty or whitespace-only text block, a tool-call ID from another provider with characters Claude rejects, or a signed thinking block that was changed on the way back. Check history validity before the request goes out."
  - question: "Should an agent run a tool call whose streamed JSON arguments were cut off?"
    answer: "No. If the stream ended without a stop event, or stopped on max_tokens inside a tool call, treat the call as truncated: do not run it, even if JSON repair can make the arguments parse. Repair is fine for complete but messy JSON."
  - question: "Is an allowlist of read-only shell commands safe for auto-approval?"
    answer: "Not on its own. Advisories in several coding agents show read-only binaries running code through flags such as rg --pre or find -fprintf, parameter expansion, environment-variable prefixes, repository git config, and allowlists keyed on the basename so that ./cat matches cat. Parse the command, check flags and assignments, and resolve the executable path."
  - question: "How do I check an agent framework before adopting it?"
    answer: "Run the checklist at the end of this post: kill a stream mid tool call, switch providers mid-session, cancel during a tool call and resume, load an MCP tool with a top-level anyOf, compare billed usage with reported usage across a retry, and try the known shell and SSRF bypasses against its approval and fetch guards."
---

**Summary.** Agent frameworks are young, and they break in the same places. We read the public bug trackers and security advisories of about twenty agent frameworks, provider SDKs, MCP SDKs and coding agents, and grouped the confirmed bugs into classes. Fifteen classes show up in three or more unrelated projects. This post lists them by layer. Each one has the symptom you will see, the cause, real upstream issues, and the fix that works. If you are debugging, start with the [symptom lookup table](#symptom-lookup).

*As of December 2026. Issue states change; every link below was checked on 2026-12-15.*

**Key takeaways**

- **The bugs live at the seams,** not in the agent loop: provider adapters, history replay, schemas, MCP, and the guards around tools.
- **Most 400 errors on turn two or later are history bugs.** The history you send back is not valid for the provider that receives it.
- **A stream that stops without a stop event is a failure.** Don't run the tool call it was building.
- **Text matching is not a security boundary.** Shell allowlists, protected paths and SSRF blocklists keep getting bypassed by spelling the same thing another way.
- **Cost bugs are silent.** Dropped cache tokens and cache-breaking prompts show up on the invoice, not in the logs.
{: .key-takeaways}

## Symptom lookup {#symptom-lookup}

Find what you are seeing, then jump to the suspect.

| You see | Likely suspect |
|---|---|
| A tool runs with odd, empty or half-filled arguments | [1. Dead stream treated as success](#s1-dead-streams) |
| An answer that just stops mid-sentence, reported as complete | [1. Dead stream treated as success](#s1-dead-streams) |
| 400 mentioning `thinking`, `signature` or "reasoning item" after a few turns | [2. Reasoning replayed in the wrong shape](#s2-reasoning-replay) |
| 400 after the user cancelled or interrupted a run | [3. Orphan tool calls](#s3-orphan-calls) |
| 400 "must contain non-whitespace text", or a tool-call ID pattern error, after switching models | [4. History the next provider won't accept](#s4-picky-history) |
| Every request in a session fails after one MCP server is added | [5. Tool schemas the provider rejects](#s5-schemas) |
| An MCP stdio server "disconnects" for no reason; a write tool runs twice | [6. MCP lifecycle and result semantics](#s6-mcp) |
| The model sees `[Image: iVBOR...]`, a struct pointer, or nothing where a file should be | [7. Media and non-text content](#s7-media) |
| Your cost dashboard is lower than the invoice | [8. Usage that doesn't add up](#s8-usage) |
| `cache_read` stays at 0; the bill jumped after a release | [9. Prompt-cache breakers](#s9-cache) |
| After compaction the agent forgets its task, or leaks data that was redacted elsewhere | [10. Compaction that cuts the wrong thing](#s10-compaction) |
| An "auto-approved read-only" command wrote a file or ran a program | [11. Shell approval bypass](#s11-shell) |
| The agent read or wrote a file outside the workspace | [12. Path confinement by string matching](#s12-paths) |
| A fetch tool reached `169.254.169.254` or an internal host | [13. SSRF filter bypass](#s13-ssrf) |
| A web page you visited started an agent run on localhost | [14. Unauthenticated local servers](#s14-local) |
| CPU stays high or ports stay taken after the agent exits | [15. Orphan processes](#s15-orphans) |

## Why every framework breaks in the same places

An agent harness is a thin loop wrapped in a lot of translation. It turns one internal conversation into the wire format of several providers, streams responses back token by token, converts tool schemas, speaks MCP to servers it didn't write, and decides which shell commands to run without asking. Each of those is a boundary, and each provider has its own rules about what is valid on the other side.

Three things make the same bugs repeat:

1. **Provider rules are mostly undocumented until you break them.** Which characters a tool-call ID may hold, whether a whitespace-only text block is allowed, and how a signed thinking block must come back are learned from 400s.
2. **The happy path hides the bug.** Streams usually end cleanly, users rarely cancel mid-tool-call, and most MCP tools have plain schemas. The bug appears on turn 40 of a long session, after a fallback, or on one unusual server.
3. **Security checks are written against strings, and the shell, the file system and the network all have many ways to spell the same thing.**

When we audited our own Go harness against these classes, we found the same mistakes in about 30 of the ~190 classes we checked. Nobody is immune; the point of this list is to make the checks cheap.

## Layer 1: provider adapters and streaming

### 1. Dead stream treated as success {#s1-dead-streams}

**Symptom.** A tool runs with truncated or empty arguments, or a reply that stops mid-sentence is shown as a finished answer.

**Cause.** The adapter builds the response from stream deltas and finalizes whatever it has when the stream ends, whether or not a stop event arrived. Partial tool-call JSON gets "repaired" or parsed as `{}`. Some assemblers also merge parallel tool calls, or fail to close one on its end chunk.

**Seen in.**
- LangChain: [ChatAnthropic reports successful completion without `message_stop`](https://github.com/langchain-ai/langchain/issues/42044)
- ADK Python: [LiteLlm finalizes a cut-off stream as `finish_reason` STOP with no error](https://github.com/google/adk-python/issues/7693)
- langchain-aws: [replaying a streamed tool call with invalid JSON input fails](https://github.com/langchain-ai/langchain-aws/issues/1357)
- ADK Go: [aggregator does not close a streamed function call on its end chunk](https://github.com/google/adk-go/issues/2461)

**Fix that works.** Make "complete" an explicit state that only a stop event sets. A stream that ends without one is an error, retryable if nothing has been shown yet. A tool call cut off by `max_tokens` or a dead stream is marked truncated and never executed. JSON repair is still useful for complete but messy arguments (see [why one repair pass isn't enough](/blog/json-repair-layers/)); it must not be used to make a truncated call runnable.

**Quick test.** Kill the connection halfway through a long tool-call argument. The run should fail or retry, never call the tool.

## Layer 2: history and reasoning replay

### 2. Reasoning replayed in the wrong shape {#s2-reasoning-replay}

**Symptom.** 400 errors naming `thinking`, `signature` or a "reasoning item", usually a few turns in, after a fallback, or only on one provider.

**Cause.** Thinking and reasoning blocks carry opaque signatures or encrypted content that must come back byte for byte, to the same provider, model family and account. Adapters drop the empty text of a signature-only block, rebuild the block as a different type, or send it to a different model.

**Seen in.**
- pydantic-ai: [history with a dropped tool call between two signed thinking blocks is rejected](https://github.com/pydantic/pydantic-ai/issues/16951)
- LangChain: [a streamed empty thinking block loses its `thinking` key, and replay fails](https://github.com/langchain-ai/langchain/issues/39055)
- go-genai: [`omitempty` drops the empty text of Gemini 3's signature part, so Vertex returns 400](https://github.com/googleapis/go-genai/issues/931)

**Fix that works.** Store reasoning parts exactly as received, along with who produced them (provider, model, account or deployment). On replay, send them back unchanged only to the same producer; strip them for anyone else. Test with empty-text thinking blocks, which are the ones that get mangled.

### 3. Orphan tool calls after cancel or interrupt {#s3-orphan-calls}

**Symptom.** After a user cancels or interrupts a run, every later request fails with a 400 about a tool call without a result (or a reasoning item without its follow-up). Worse, a call that was never approved runs on resume.

**Cause.** The history now ends with a tool call and no result, or pruning removed a call but kept the reasoning that led to it. Providers require pairs. Some frameworks also accept tool calls submitted by the client and execute them.

**Seen in.**
- Codex: [400 after a double interruption: "reasoning item without required following item"](https://github.com/openai/codex/issues/5778)
- Vercel AI SDK: [`pruneMessages` must drop reasoning parts whose tool calls were pruned](https://github.com/vercel/ai/issues/23124)
- pydantic-ai advisory: [a dangling client-submitted tool call can execute](https://github.com/pydantic/pydantic-ai/security/advisories/GHSA-jpr8-2v3g-wgf9)

**Fix that works.** On resume, answer every unanswered call with an explicit "cancelled" result, and never re-execute it. Anything that trims history (pruning, masking, compaction) removes a call, its result and its reasoning together. Never execute a tool call that came from the client instead of the model.

### 4. History the next provider won't accept {#s4-picky-history}

**Symptom.** A session works on one model and fails after a switch or a fallback, with errors about blank text or an invalid tool-call ID.

**Cause.** Each provider has its own validity rules. Claude rejects whitespace-only text blocks and tool-call IDs outside `[a-zA-Z0-9_-]`. Other providers produce IDs with other characters and accept blank text.

**Seen in.**
- pydantic-ai: [a whitespace-only user prompt is sent as a text block, which Anthropic rejects](https://github.com/pydantic/pydantic-ai/issues/11124)
- LangChain.js: [whitespace-only content before a tool call is replayed as a blank text block](https://github.com/langchain-ai/langchainjs/issues/12326)
- pydantic-ai: [another provider's tool-call ID is sent unchanged](https://github.com/pydantic/pydantic-ai/issues/14062); agno has [the same bug](https://github.com/agno-agi/agno/issues/10887)

**Fix that works.** Normalize in the outbound adapter, per provider: drop or replace blank text, rewrite IDs into the provider's alphabet with a stable mapping so calls and results still pair, merge consecutive same-role turns, and put tool results first where the provider requires it. Keep the internal history provider-neutral.

## Layer 3: tool schemas

### 5. Tool schemas the provider rejects {#s5-schemas}

**Symptom.** One new tool, usually from an MCP server, and every request in the session fails with a 400. Or a tool receives the wrong value types.

**Cause.** JSON Schema is not one dialect. Providers reject a top-level `anyOf`/`oneOf`/`allOf`, require `properties` even when there are none, limit tool names (length, no dots), and some need `$ref` inlined, which can blow up exponentially. Converters also "normalize" too much, for example lowercasing literal values.

**Seen in.**
- goose: [a top-level `allOf`/`anyOf`/`oneOf` input schema 400s every request](https://github.com/aaif-goose/goose/issues/12773)
- langchain-mcp-adapters: [missing `properties` for MCP tools with no parameters](https://github.com/langchain-ai/langchain-mcp-adapters/issues/137)
- ADK Go: [adapters lowercase literal `type` values during schema conversion](https://github.com/google/adk-go/issues/2927)
- pydantic-ai advisory: [repeated `$ref`s expand exponentially when inlined](https://github.com/pydantic/pydantic-ai/security/advisories/GHSA-7494-925c-rrxv); and [MCP tool names with dots are passed to APIs that reject them](https://github.com/pydantic/pydantic-ai/issues/17155)

**Fix that works.** Treat schema conversion as a per-provider compiler with tests. Wrap or flatten top-level combinators, add empty `properties`, sanitize and length-cap names (and detect collisions after sanitizing), cap `$ref` expansion, and never change enum or const values. Quarantine a tool whose schema can't be converted instead of failing the whole session.

## Layer 4: MCP

### 6. MCP lifecycle and result semantics {#s6-mcp}

**Symptom.** A stdio server drops after it prints a log line. A cancelled call keeps running on the server. A write tool runs twice. Tool errors are counted as successes, or harmless results as errors.

**Cause.** MCP adds a second protocol with its own lifecycle: stdio framing, cancellation notifications, retries, and an `isError` flag that is easy to map the wrong way.

**Seen in.**
- MCP Go SDK: [a malformed JSON frame on stdout ends the stdio session](https://github.com/modelcontextprotocol/go-sdk/issues/1209); [closing right after a cancelled call drops `notifications/cancelled`](https://github.com/modelcontextprotocol/go-sdk/issues/1505)
- OpenAI Agents SDK: [MCP retries re-send `call_tool` after a lost reply, so a write tool runs twice](https://github.com/openai/openai-agents-python/issues/6366); [empty tool output flagged as an errored result](https://github.com/openai/openai-agents-python/issues/1035)
- pydantic-ai: [`isError: true` turned into a retry instead of a result the model can read](https://github.com/pydantic/pydantic-ai/issues/5217)

**Fix that works.** Skip and log non-JSON stdout lines. Flush the cancel notification before closing. Retry only tools that are marked idempotent. Pass `isError` results to the model as tool errors it can reason about, and count them as failures in metrics and audit. Treat server-supplied annotations like `readOnlyHint` as untrusted hints, not approvals.

### 7. Media and non-text content {#s7-media}

**Symptom.** The model sees a wall of base64 text, a Go struct pointer, or nothing where a file or image should be. Or an image is rejected for size even though the file is under the limit.

**Cause.** Tool results and attachments are treated as text by default. Embedded resources and binary content are stringified or dropped, the media type is taken from the file extension instead of the bytes, and size limits are checked before base64 encoding grows the payload by a third.

**Seen in.**
- pydantic-ai: [binary content from a tool sent as base64 JSON text](https://github.com/pydantic/pydantic-ai/issues/15635); [media type taken from the URL extension, not the server's Content-Type](https://github.com/pydantic/pydantic-ai/issues/17626)
- CAMEL: [MCP tools drop the text of embedded resources](https://github.com/camel-ai/camel/issues/4591); Crush: [embedded resources render as a raw struct pointer](https://github.com/charmbracelet/crush/issues/3846)
- LangChain: [image size grows after base64 encoding](https://github.com/langchain-ai/langchain/issues/21654)

**Fix that works.** Carry media as typed parts end to end, not as strings. Handle every MCP content type (text, image, audio, embedded resource, resource link). Sniff the media type from the bytes, check limits on the encoded size, and cap rasterization of PDFs and video.

## Layer 5: cost, caching and compaction

### 8. Usage that doesn't add up {#s8-usage}

**Symptom.** Your own cost numbers are lower (or higher) than the provider's invoice.

**Cause.** Cache-write and cache-read tokens are dropped or counted twice, reasoning tokens are double-counted inside output, and usage from retries, truncated responses and side calls (compaction, judges, sub-agents) never reaches the run total.

**Seen in.**
- Vercel AI SDK: [cache tokens of the compaction iteration missing from usage](https://github.com/vercel/ai/issues/24759)
- LangChain: [`cache_creation` is 0 when tokens were written to cache](https://github.com/langchain-ai/langchain/issues/41610)
- OpenAI Agents SDK: [billed usage dropped for a response cut off at `max_output_tokens`](https://github.com/openai/openai-agents-python/issues/6025)
- pydantic-ai: [compaction judge retries undercounted in run usage](https://github.com/pydantic/pydantic-ai/issues/18149)

**Fix that works.** Normalize every provider's usage into one shape (input, cache read, cache write, output, reasoning) and document whether input is inclusive of cache. Record usage for every billed call, including failed, truncated and internal ones. Reconcile against the provider's billing export once, in a test.

### 9. Prompt-cache breakers {#s9-cache}

**Symptom.** `cache_read` stays near zero, or the bill jumps after a release that "changed nothing".

**Cause.** Something near the top of the prompt changes on every request or session: a timestamp or per-session path in the system prompt, tools reordered or added mid-session, a state block inserted before the history.

**Seen in.**
- Claude Code: [a per-session path in the system prompt makes every new session miss the cache](https://github.com/anthropics/claude-code/issues/117085)
- Vercel AI SDK: [late tools moved to the front, which breaks the OpenAI prompt cache](https://github.com/vercel/ai/issues/26124)
- Codex: [repeated cache misses after world-state updates in long sessions](https://github.com/openai/codex/issues/66208)
- OpenAI Agents SDK: [nested sub-agent runs never hit the prompt cache](https://github.com/openai/openai-agents-python/issues/5085)

**Fix that works.** Order the prompt from most stable to least: tools, system prompt, history, then per-turn context. Keep tool lists stable for a session. Alert on cache hit rate per call. The [prompt caching for beginners](/blog/prompt-caching-for-beginners/) post has the math and a script that prints the hit rate.

### 10. Compaction that cuts the wrong thing {#s10-compaction}

**Symptom.** After compaction the agent forgets the task, a 400 appears about a missing tool result, or data that was redacted in the main prompt appears in the summary request.

**Cause.** The summarizer is a second model call with its own path. It truncates the previous summary as if it were tool output, splits call/result pairs at the cut, ignores run-level settings, or reads the raw history instead of the redacted view.

**Seen in.**
- ADK Go: [fix for the tool-content cap truncating the rolling summary](https://github.com/google/adk-go/pull/1434)
- pydantic-ai: [compaction should start from the redacted view, not raw history](https://github.com/pydantic/pydantic-ai/issues/16891); [summary requests ignore run-level settings such as `openai_store=False`](https://github.com/pydantic/pydantic-ai/issues/15451)
- Vercel AI SDK: [pruning must drop reasoning whose tool calls were pruned](https://github.com/vercel/ai/issues/23124)

**Fix that works.** Send the summarizer the same redacted, policy-checked view the main model sees, with the same run settings. Cut only at turn boundaries. Never truncate the previous summary, and keep the current task's opening message out of what gets summarized.

## Layer 6: security around tools

### 11. Shell approval bypass {#s11-shell}

**Symptom.** A command auto-approved as "read-only" wrote a file, ran a program or changed git config.

**Cause.** The allowlist checks the command name and ignores the rest. Read-only tools have flags that execute (`rg --pre`, `find -fprintf`, `sort -o`), bash expands parameters at run time, environment-variable prefixes and repository config change what a binary does, and a basename match lets `./cat` pass as `cat`.

**Seen in.**
- Claude Code advisories: [`find`](https://github.com/anthropics/claude-code/security/advisories/GHSA-qgqw-h4xq-7w8w) and [`rg`](https://github.com/anthropics/claude-code/security/advisories/GHSA-qxfv-fcpc-w36x) bypassing the approval prompt
- Roo Code advisory: [code execution through bash parameter expansion and indirect reference](https://github.com/RooCodeInc/Roo-Code/security/advisories/GHSA-2rm5-cvcm-7592)
- Codex: [safe-list keyed on the executable basename, so `./cat` is auto-approved](https://github.com/openai/codex/issues/37078); goose advisory: [command execution through git `core.fsmonitor`](https://github.com/block/goose/security/advisories/GHSA-r5pp-p5r8-466r)

**Fix that works.** Parse commands into an AST and rate every command in it, including substitutions and `bash -c` bodies. Check flags per binary, treat any variable assignment prefix as risky, resolve the executable to a trusted path, and fail closed on anything the parser doesn't understand. A sandbox is the real backstop; the classifier only decides when to ask.

### 12. Path confinement by string matching {#s12-paths}

**Symptom.** The agent read or wrote outside the workspace, or read a "protected" file like `~/.aws/credentials`.

**Cause.** Confinement is a prefix or pattern match on the path text. `/work-evil` starts with `/work`, symlinks point outside, a model-supplied working directory moves the boundary, and protected-path rules miss case, glob and quoting variants.

**Seen in.**
- Claude Code advisories: [path prefix collision](https://github.com/anthropics/claude-code/security/advisories/GHSA-pmw4-pwvc-3hx2); [symlink following allows writes outside the workspace](https://github.com/anthropics/claude-code/security/advisories/GHSA-vp62-r36r-9xqp)
- Roo Code advisory: [symlink bypass of `.rooignore`](https://github.com/RooCodeInc/Roo-Code/security/advisories/GHSA-p76r-7mc3-qh7c)
- crewAI advisory: [FilePath symlink containment bypass](https://github.com/crewAIInc/crewAI/security/advisories/GHSA-wp6h-6xxh-g8fp); Codex advisory: [sandbox bypass in path configuration logic](https://github.com/openai/codex/security/advisories/GHSA-w5fx-fh39-j5rw)

**Fix that works.** Compare resolved paths with a relative-path check (no `..` segment), resolve symlinks on every existing prefix, and open files relative to a root handle (`openat`, `O_NOFOLLOW`, Go's `os.Root`) to close the check-then-use race. Match protected paths after canonicalizing, not on what the model typed.

### 13. SSRF filter bypass {#s13-ssrf}

**Symptom.** A fetch tool, URL loader or even a token counter reached cloud metadata or an internal service.

**Cause.** The blocklist checks the URL string. The same address has many spellings (IPv6 forms, zone IDs, decimal or hex IPv4, NAT64, a trailing dot), redirects go somewhere else, and DNS can answer differently on the second lookup.

**Seen in.**
- pydantic-ai advisory: [metadata blocklist bypass via IPv6-encoded address forms](https://github.com/pydantic/pydantic-ai/security/advisories/GHSA-cqp8-fcvh-x7r3)
- LangChain advisory: [image token counting SSRF protection bypassed via DNS rebinding](https://github.com/langchain-ai/langchain/security/advisories/GHSA-r7w7-9xr2-qq2r); LangChain.js: [SSRF bypass via redirect chaining](https://github.com/langchain-ai/langchainjs/security/advisories/GHSA-mphv-75cg-56wg)
- MCP Inspector advisory: [the destination guard misses the NAT64 prefix](https://github.com/modelcontextprotocol/inspector/security/advisories/GHSA-v2gx-m79c-pvxj)

**Fix that works.** Check the IP you actually connect to, in the dialer, after DNS resolution, and on every redirect. Unmap IPv4-in-IPv6 and NAT64 before checking. Look for any code path that fetches a URL as a side effect, such as counting tokens for an image.

### 14. Unauthenticated local servers {#s14-local}

**Symptom.** A web page you visited triggered an agent run, read tokens, or called tools on a server bound to localhost.

**Cause.** Local dev UIs and MCP servers trust "localhost" as a boundary. With CORS `*`, no auth and no `Host` header check, any website can reach them, directly or through DNS rebinding.

**Seen in.**
- pydantic-ai advisories: [a visited website can trigger agent runs on the local chat endpoint](https://github.com/pydantic/pydantic-ai/security/advisories/GHSA-h4xc-3qfq-jf93); [no `Host` header check, so DNS rebinding works](https://github.com/pydantic/pydantic-ai/security/advisories/GHSA-q2xc-rrxj-58x9)
- MCP SDK advisories: [TypeScript](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-w48q-cv73-mx4w) and [Python](https://github.com/modelcontextprotocol/python-sdk/security/advisories/GHSA-9h52-p55h-vw2f): DNS rebinding protection disabled by default
- MCP Inspector advisory: [DNS-rebinding information disclosure](https://github.com/modelcontextprotocol/inspector/security/advisories/GHSA-vcc9-3xgm-p9v4)

**Fix that works.** Require a per-launch token, validate `Host` and `Origin` against an allowlist, and never reflect CORS origins on endpoints that run tools. Bind to `127.0.0.1`, not `0.0.0.0`.

### 15. Orphan processes {#s15-orphans}

**Symptom.** After the agent exits or the terminal closes, shells, MCP servers or browsers keep running, burning CPU or holding ports.

**Cause.** Child processes are started in their own process group or detached from cancellation, and nothing kills the group on shutdown or on `SIGHUP`.

**Seen in.**
- Codex: [orphaned processes burn CPU when the terminal is closed](https://github.com/openai/codex/issues/14962)
- Claude Code: [MCP servers not terminated on exit](https://github.com/anthropics/claude-code/issues/1935)
- Cline: [sidecar process left running after app exit](https://github.com/cline/cline/issues/14221)

**Fix that works.** Track every child, kill its whole process group on cancel, exit and `SIGHUP`, and use OS help where it exists (`PR_SET_PDEATHSIG` on Linux, Job Objects on Windows). Add a test that starts `sleep 300` through the shell tool, exits, and checks it is gone.

## Checklist: building or choosing an agent framework {#checklist}

Run these before you trust a framework, yours or someone else's. Each one maps to a suspect above.

**Streams and history**
- [ ] Kill the stream mid tool call: the tool must not run. ([1](#s1-dead-streams))
- [ ] Turn on thinking, switch provider mid-session, and continue for five turns. ([2](#s2-reasoning-replay), [4](#s4-picky-history))
- [ ] Cancel during a tool call, then send a new message. No 400, no re-execution. ([3](#s3-orphan-calls))
- [ ] Send a whitespace-only message to every provider you support. ([4](#s4-picky-history))

**Tools and MCP**
- [ ] Load a tool with a top-level `anyOf`, one with no parameters, and one whose name has a dot. ([5](#s5-schemas))
- [ ] Point it at an MCP stdio server that logs to stdout. ([6](#s6-mcp))
- [ ] Return `isError: true`, an embedded resource and an image from an MCP tool. ([6](#s6-mcp), [7](#s7-media))

**Cost**
- [ ] Compare reported usage with the provider's billing for one session that includes a retry and a compaction. ([8](#s8-usage))
- [ ] Log cache hit rate per call; it should climb after turn one. ([9](#s9-cache))
- [ ] Put a secret in an early turn that redaction catches, then force compaction and inspect the summary request. ([10](#s10-compaction))

**Security**
- [ ] Try `rg --pre`, `find -fprintf`, `GIT_CONFIG_COUNT=…`, `${x@P}` and `./cat` against auto-approval. ([11](#s11-shell))
- [ ] Try a symlink out of the workspace and `~/.AWS/credentials`. ([12](#s12-paths))
- [ ] Fetch `http://169.254.169.254./`, `http://[::ffff:a9fe:a9fe]/` and a redirect to metadata. ([13](#s13-ssrf))
- [ ] From a browser tab, `fetch()` every local port the agent opens. ([14](#s14-local))
- [ ] Exit mid-command and look for leftover processes. ([15](#s15-orphans))

## How this list was made {#method}

We read bug-labelled issues (preferring ones closed with a fix) and published security advisories from pydantic-ai, Google ADK (Go and Python) and go-genai, LangChain, LangGraph, LangChain.js and langchain-mcp-adapters, the OpenAI Agents SDK, the MCP Go, TypeScript and Python SDKs, the Anthropic and OpenAI Go SDKs, the AWS Bedrock runtime SDK, the Vercel AI SDK, and the coding agents Codex, Claude Code, goose, OpenHands, Cline and Roo Code, plus crewAI and a few others. Confirmed bugs were grouped into about 190 classes. A class made this list only if it showed up in three or more unrelated projects. Every link was checked against GitHub on 2026-12-15.

These are not knocks on any project. Most of the issues above were found, reported and fixed in the open, which is the only reason a list like this can exist. If you maintain an agent framework, the most useful thing you can do is turn the checklist into tests.
