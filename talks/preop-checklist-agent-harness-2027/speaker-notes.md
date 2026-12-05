# Speaker Notes & CFP Package: Talk H, A Pre-Op Checklist for AI Agent Harnesses

- **Talk directory:** `talks/preop-checklist-agent-harness-2027/`
- **Canonical essay:** [Treat Every Agent Task Like Surgery](/blog/pre-op-checklist-ai-agent-harness/)
- **Implementation:** Genie, `pkg/tools/readiness.go`, `pkg/mcp/readiness.go`, `pkg/orchestrator/operation_brief.go` ([appcd-dev/genie#988](https://github.com/appcd-dev/genie/pull/988)); design doc `docs/preop-harness.md`
- **Formats:** 20-minute session (deck as written, ~17 min + Q&A) · 10-minute lightning cut (see §3)
- **Good-fit tracks:** agent runtimes / harness engineering, MCP, AI reliability / SRE, Go. Check each event's current CFP dates before submitting; none are assumed here.

---

## 1. CFP submissions

### Variant A: Agent harness / AI engineering track
* **Title:** *Treat Every Agent Task Like Surgery: A Pre-Op Checklist for AI Agent Harnesses*
* **Abstract:**
  > In 2008 the WHO introduced a 19-item checklist with three short pauses: sign-in, time-out, sign-out. Major surgical complications fell by about a third. The surgeons didn't get better; the team stopped letting avoidable surprises reach the table.
  >
  > Agent harnesses need the same discipline. Recent benchmarks show that choosing the best harness gains about as much as choosing the best model, yet most harnesses hand the model a half-checked tool list and sometimes swap tools mid-run. In our own multi-harness Terminal-Bench runs, the costliest failures were not reasoning errors. They were a shell tool that ate the whole task budget, and an MCP integration that silently vanished, after which the model summarized work it never did.
  >
  > This talk maps the surgical checklist onto an agent harness: check the instruments before the first model call, brief the model on what is and isn't available, keep the tool list fixed for the run (mask, don't remove), and count the instruments afterwards. We connect each step to prior work (ReWOO, LLMCompiler, RAG-MCP, Manus's context engineering, Anthropic's tool search, CaMeL), weigh it against the on-demand counter-argument (MCP-Zero), and show the readiness brief we shipped in Genie, an open-source Go agent harness: zero cost when healthy, cache-stable, and secret-free.
* **Takeaways:**
  1. A four-pause checklist for any harness: instrument check, brief, fixed tray, debrief
  2. Why changing the tool list mid-run breaks the KV cache, and how to mask instead
  3. How to add readiness checks without adding latency (the listing is the probe)
  4. How to brief a model on missing tools so it reports gaps instead of fabricating success

### Variant B: Reliability / SRE track
* **Title:** *Pre-Flight Checks for AI Agents: Stop Letting Broken Tools Reach the Model*
* **Abstract:** Lead with the two war stories (budget-eating shell call, silently vanished integration), then the checklist and the readiness brief. Frame fabricated success as an incident class, and the brief's "never claim an action through an unavailable integration succeeded" as its mitigation.

---

## 2. Timing (20-minute slot)

| Slides | Section | Time |
|---|---|---|
| 1–3 | Hook, WHO checklist, the analogy | 2:40 |
| 4–6 | Harness ≈ model; two war stories | 3:00 |
| 7–9 | Prior art, counter-argument, KV cache | 3:30 |
| 10–11 | Checklist mapping; Genie audit | 2:10 |
| 12–14 | What shipped: readiness, brief, properties | 3:00 |
| 15–17 | Roadmap, index card, close | 2:30 |
| | **Total** | **~16:50** + Q&A |

## 3. Lightning cut (10 minutes)

Keep slides 1, 2, 3, 6, 8, 10, 13, 14 and 16. Drop the prior-art table (mention ReWOO and Manus in one sentence each), the KV-cache slide, and the Genie audit.

---

## 4. Delivery notes

- **Don't oversell results.** The readiness brief is shipped; the benchmark re-run is not done. If asked "how much did it improve the pass rate?", answer: not measured yet, and here are the metrics we'll track (slide 15).
- **Statistics source:** Haynes et al., *A Surgical Safety Checklist to Reduce Morbidity and Mortality in a Global Population*, NEJM 2009. Major complications 11.0% → 7.0%; inpatient deaths 1.5% → 0.8%.
- **Harness ≈ model claim:** cite *How good is your harness?* (ICML 2026) on Terminal-Bench 2.0. Don't quote a specific delta from memory.
- **War story details:** the `run_shell` fix used process groups, killed the group on timeout, bounded the pipe drain and capped captured output at 256 KiB.

## 5. Anticipated Q&A

- **"Why not just give the model every tool?"** Prompt bloat lowers selection accuracy (RAG-MCP), and large catalogs don't fit. Use a core tray plus a fetch path.
- **"Doesn't the brief cost tokens?"** Only when something is down, and it is rendered once per turn, so it is cached after the first call.
- **"Why not show the real error?"** Dial errors can contain URLs, headers and tokens. The model needs to know *that* the integration is down, not why at transport level; operators get details in the logs.
- **"What about tools that fail mid-run anyway?"** Circuit breakers and per-tool timeouts still apply. The checklist reduces surprises; it doesn't remove the need for intra-op handling.
- **"Masking: how without provider support?"** Keep the tool listed and reject the call in middleware with a structured "not available now, use X" result. Native `allowed_tools`-style support is an optimization.

## 6. References

- Haynes et al., NEJM 2009 (WHO Surgical Safety Checklist)
- ReWOO: arXiv:2305.18323 · LLMCompiler: arXiv:2312.04511
- ToolLLM: arXiv:2307.16789 · RAG-MCP: arXiv:2505.03275 · MCP-Zero: arXiv:2506.01056
- Manus, *Context Engineering for AI Agents: Lessons from Building Manus* (2025)
- Anthropic, *Introducing advanced tool use* (tool search tool, 2025)
- SWE-agent: arXiv:2405.15793 · CaMeL: arXiv:2503.18813 · Design Patterns for Securing LLM Agents: arXiv:2506.08837
- *How good is your harness?* (ICML 2026) · Terminal-Bench 2.0
