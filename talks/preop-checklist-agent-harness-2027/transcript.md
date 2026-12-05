# Spoken Presentation Script: Talk H, A Pre-Op Checklist for AI Agent Harnesses

**Title:** *Treat Every Agent Task Like Surgery: A Pre-Op Checklist for AI Agent Harnesses*
**Slide numbers match [`deck.md`](./deck.md) / `exports/deck.pdf` (17 slides).**

---

**Slide 1: Title**

Hi everyone, I'm Sabith, a principal engineer at StackGen. Quick show of hands: who has watched an agent spend ten minutes fighting a tool that was broken before the task even started?

That's what this talk is about. Not smarter models. Better preparation.

---

**Slide 2: Surgeons don't find a broken instrument after the first incision**

In 2008 the World Health Organization introduced a surgical checklist. Nineteen items, three short pauses: sign-in before anaesthesia, a time-out before the first incision, and sign-out before the patient leaves the room.

It was tested in eight hospitals around the world. Major complications fell by about a third, and deaths nearly halved.

The surgeons didn't get better in that time. The team just stopped letting avoidable surprises reach the operating table. Keep that in mind, because it's the whole talk.

---

**Slide 3: The analogy**

Here's the mapping. The patient and the procedure are the user's task. The surgeon is the model, the inference provider doing the actual work. The instrument tray is the list of tools we send with the request. And the harness, the code we write around the model, is the scrub nurse: it assembles the tray, checks it, and hands things over.

When an agent fails, we usually blame the surgeon. Very often it was the nurse.

---

**Slide 4: Harness choice ≈ model choice**

This isn't just a feeling. A paper at ICML this year, *How good is your harness?*, found that on Terminal-Bench 2.0, choosing the best harness gains about as much as choosing the best model.

We saw the same thing. We ran our harness, Genie, side by side with OpenHands, Goose and Pi, all on the same model. And when we read the failed runs, what went wrong was rarely the model's reasoning.

---

**Slide 5: War story one, the tool that ate the budget**

First one. Our shell tool ran a pipeline. It hit its timeout, and the harness killed the shell, but not the child processes in the pipeline. Those children kept the output pipe open, so the call never returned. It ran past its ten-minute timeout and burned the entire nine-hundred-second task budget.

The model never got a second chance. An instrument failed in the middle of the operation, and nobody had checked it for that failure mode.

---

**Slide 6: War story two, the integration that silently vanished**

The second one worries me more. An MCP server failed to connect. Our harness did the reasonable-sounding thing: it skipped that server and carried on. Its tools just weren't in the list, and nobody told the model.

Then the user asks, "check the open PRs." The model searches for a tool, finds nothing, tries calling one by name, gets "not found", and then improvises. In the worst runs, it summarized work it never did.

A missing instrument the surgeon didn't know about turned into a fabricated report.

---

**Slide 7: What the research already says**

When I went looking, nobody had applied the surgical checklist to agents. But every step of it already has prior work behind it.

Briefing the whole operation first is ReWOO and LLMCompiler: plan the tool calls up front, then execute. Picking instruments for this patient is tool retrieval, from ToolLLM's retriever and RAG-MCP. Not changing the tray mid-operation is the best lesson from Manus's context engineering write-up: mask tools, don't remove them. A core tray plus fetching on request is Anthropic's tool search. Tools built for the operator is SWE-agent. And locking the plan before you read untrusted input is CaMeL, which turns plan-then-execute into a security control.

---

**Slide 8: The counter-argument**

There's a fair objection. MCP-Zero argues you should not lay out every instrument: let the agent ask for tools when it needs them. And RAG-MCP shows that selection accuracy actually drops as you put more tools in the prompt. Anthropic's own advice is to keep three to five tools always loaded and defer the rest.

So "everything upfront" is wrong at scale. But "everything on demand" leaves the model guessing about what exists. The synthesis is: a checked core tray, laid out up front, kept fixed for the run, with one approved way to request more.

---

**Slide 9: Why "kept fixed" matters, the KV cache**

Why fixed? Because of the cache. The prompt prefix is matched left to right, and tool schemas come first. If you change the tool list, every later block misses the cache: the system prompt, the whole history. You also leave earlier turns referring to tools that no longer exist.

Manus calls KV-cache hit rate the single most important production metric for an agent. Swapping instruments mid-operation costs money and confuses the surgeon.

---

**Slide 10: The checklist, mapped to a harness**

Here's the slide to photograph. Sign-in becomes the instrument check: are the integrations up, are the tokens valid, is the sandbox alive? Time-out becomes the brief: the goal, the tools on the tray, the tools that are not available, the stop rule, what "done" means. During the operation, the tray doesn't change. And sign-out becomes the debrief: which tools did we have to fetch mid-run, and how do we lay out a better tray next time?

---

**Slide 11: Audit, where Genie stood**

I audited our own harness against this, and it was better than I expected. We already chose tools up front, from pinned tools, discovery tools, and the top semantic matches for the question. The tool list was already fixed in Simple mode and on providers that cache. And there was already an approved way to fetch more, `search_tools` and `call_tool`, that doesn't change the list.

But the two gaps were exactly the war stories. No instrument check: failed MCP servers were dropped silently. And no brief telling the model what was missing.

---

**Slide 12: What we shipped, tools report their own readiness**

So the first piece is small. Tool providers can optionally report which of their sources are down. The registry collects the reports, sorts them and de-duplicates them, so the output is deterministic.

The MCP client reports servers whose tool listing just failed. And here's the design choice I'd encourage everyone to copy: the listing is the probe. We already list the whole catalog early in every turn. The readiness check reads the result of that listing, so it adds no network calls and no latency.

---

**Slide 13: What we shipped, the brief**

The second piece is the brief. If something is down, the model gets one trusted system message: these integrations failed their check, their tools aren't available, plan with what you have, and if you need one of them, finish what you can and say which one was missing.

And the last line: "Never claim an action through an unavailable integration succeeded." That one sentence turns a fabrication risk into a plain statement of what's missing.

---

**Slide 14: Three properties that matter more than the text**

Three properties matter more than the wording. First, zero cost when healthy: if nothing is down, we add nothing. A brief on every run is a tax on every run. Second, it's rendered once per turn, so every model call sees identical bytes and it becomes part of the cached prefix. Third, it's secret-free: the model gets a fixed phrase, never the raw connection error, which can carry URLs and tokens.

And because we inject it before the execution mode is chosen, every mode gets it.

---

**Slide 15: What's next**

To be honest about where we are: the brief has shipped, and the benchmark re-run has not. Next is masking instead of removing everywhere, so tools that run out of budget stay listed and answer "not now, use this instead." Then sign-out: record kit misses, tools the model had to fetch that weren't on the tray, and keep a tray template per kind of task. Then deeper checks, like token validity and sandbox liveness, run in parallel with a total limit of about three seconds. And then we measure: success rate, kit misses, mid-run tool failures, cache hit rate, and time to first tool call.

---

**Slide 16: The index-card checklist**

If you take one thing home, take this card. Check every integration before the first call, reusing the listing you already do. Lay out a core tray plus one way to fetch more. Brief the model on what's missing, with no secrets in the reasons. Freeze the tray for the run. Set the stop rule and definition of done before you start. And count the instruments afterwards.

---

**Slide 17: Close**

Most of this is plumbing. Surgeons didn't get safer by becoming better surgeons. Our agents won't either. The essay and the code are linked here. Thank you, and I'm happy to take questions.
