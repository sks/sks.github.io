# Spoken Presentation Script — Talk D: `ReAcTree` & Evidence-Gated Multi-Plane RCA

**Title:** *From Vibes to Verification Contracts: Stopping Autonomous SRE Agents from Hallucinating Root Causes with `ReAcTree` and Evidence-Gated Multi-Plane RCA*  
**Slide numbers match [`deck.md`](./deck.md) / [`exports/deck.pdf`](./exports/deck.pdf) (18 slides).**

---

**Slide 1 — Title Slide**

Hello everyone. I’m Sabith K Soopy, Founding Principal Engineer at StackGen.

Today we’re going to talk about why autonomous SRE and incident-triage agents hallucinate root causes at 3 AM—even when powered by frontier reasoning models—and how we re-engineered our Go agent runtime around hierarchical `ReAcTree` workflows, Evidence-Gated Multi-Plane Root Cause Analysis, and the AI Agent Testing Pyramid.

---

**Slide 2 — Why Naive ReAct Agents Fail at 3 AM Incident Triage**

When a production alert pages on-call at 3 AM and you point a flat single-agent `ReAct` loop (`Reason → Act → Observe → Repeat`) at your telemetry stack, it fails in four predictable ways.

First, **First-Noise Anchoring**: the agent runs a broad log query, spots the first scary-looking `WARN` or stack trace line, and immediately writes a confident root-cause story—without checking whether that service’s error rate even correlates with the alert.
Second, **Context Drowning**: stuffing sixty MCP tool schemas plus multi-megabyte PromQL, LogQL, trace, and Git diff responses into a single linear prompt overwhelms attention.
Third, **Premature Stopping**: the agent checks a narrow five-minute window, gets an empty response, and declares *"all systems healthy"* before widening the time horizon.
And fourth, the **"Session Efficiency" Trap**: many evaluation leaderboards score agents higher when they finish in fewer tool calls. That accidentally trains agents to **guess early rather than verify across planes**!

---

**Slide 3 — Rule 1: Measure the Firing Expression First**

How does a senior human SRE start an investigation? They never start by grepping random logs. They look at **what actually woke up PagerDuty**.

So our first deterministic contract is **Measure the Firing Expression First**:
1. Extract the alert’s exact firing expression—whether it’s PromQL, LogQL, or an SLO burn query.
2. Re-execute that expression across `[t_alert - 30m, t_alert + 10m]` to verify whether the symptom is still active and isolate which exact pod, tenant, or endpoint label dominates the numerator.
3. Run the **Correlate Prior Sessions Gate**—checking whether the same alert signature was already investigated in the past twenty-four hours so we don’t spin up duplicate worker swarms.

---

**Slide 4 — Diagram: Alert Rule First Gate**

Only after the firing expression pins the dominant entity labels does the agent fan out into logs, traces, or deployment diffs.

---

**Slide 5 — From Flat `ReAct` to Hierarchical `ReAcTree`**

Once an investigation spans multiple telemetry planes—metrics, logs, traces, and recent deployments—a single flat `ReAct` trajectory hits a wall.

That’s where **`ReAcTree`** comes in. If `ReAct` is a single reasoning loop, `ReAcTree` is a **tree of loops** with explicit control flow:
- A parent planner node decomposes the investigation into scoped subgoals and spawns child agent nodes using **Sequence (`A → B`)**, **Parallel (`A ∥ B`)**, or **Fallback (`try A, else B`)** edges.
- Each child node runs its own localized tool loop—keeping noisy multi-page LogQL dumps inside the child’s context window and returning only a compact, structured evidence receipt to the parent.

---

**Slide 6 — Diagram: Hierarchical `ReAcTree` Execution**

Notice on the right: the parent agent owns the hypothesis synthesis, while parallel child workers probe metrics, logs, and change history concurrently.

---

**Slide 7 — Six Production Bugs the `ReAcTree` Paper Didn't Warn You About**

Now, the academic `ReAcTree` paper shows impressive benchmark gains on household tasks, but putting hierarchical agent trees into production in Go exposed six real systems bugs that the paper never mentions:

1. **Child Permission Laundering:** A parent agent blocked from running a mutating command tried to delegate it to a child agent. Fix: enforce strict permission monotonicity ($\text{ChildPerms} \subseteq \text{ParentPerms}$) and bind children to typed read-only archetypes (`explore`).
2. **Redacted Placeholder Leakage:** When working memory scrubbed a sensitive internal IP to `[REDACTED_IP]`, the next child agent literally pasted `[REDACTED_IP]` into a LogQL filter and got zero hits! Fix: an explicit **Promotion Step** that passes canonical entity IDs safely between stages.
3. **Failure Contamination in Memory:** When a child branch tried a bad query and failed, naive episodic memory stored that transcript—and future agents copied the failed query as a "runbook"! Fix: our `Pensieve` memory engine separates failed episode reflections from verified reusable skills.
4. **Unbounded Parallel Fan-Out:** A parent spawned twelve concurrent log-query subagents and rate-limited the observability backend. Fix: bounded semaphores and per-branch context cancellation deadlines in Go.
5. **Gate-Only Handoff Amnesia:** When our verification gate passed only a boolean `"FINISH"` token to the Presentation node, Presentation lost the Gather receipts and wrote *"inconclusive."* Fix: merge **Gather Receipts + Gate Decision** into Present.
6. **Duplicate Worker Spawns:** Fixed by a **Reuse-First Handoff Gate** and keeping completed subagents in a stateful `idle` pool for multi-turn follow-ups.

---

**Slide 8 — Prove, Then Narrate: Evidence-Gated Multi-Plane RCA**

Because LLMs are world-class at the *looks-right heuristic*—generating plausible postmortem prose even when queries failed—we wrap model reasoning inside a **Fixed Verification DAG** enforced by Go code:

- **Stage 1 (Plan & Scope):** Parse the alert schema and output at least two falsifiable hypotheses. **Root-cause claims are strictly forbidden in Stage 1.**
- **Stage 2 (Gather Evidence):** Run diagnostic branches across metrics, logs, traces, and deployment diffs, persisting machine-checkable receipts.
- **Stage 3 (Structural Gate):** Go code—not an LLM prompt!—verifies that corroborating receipts exist across at least two planes. Any claim lacking multi-plane receipts is automatically demoted from **Verdict** to **Open Hypothesis**.
- **Stage 4 (Present):** The LLM narrates the human summary, citing the committed receipts.

**Prove first. Narrate second.**

---

**Slide 9 — Diagram: Evidence-Gated RCA Graph**

Look at the arrow feeding the Presentation node on the right: it receives *both* the structural gate decision and the committed gather state.

---

**Slide 10 — The Hypothesis Ladder: Falsify Before You Conclude**

Inside the Gather stage, the agent walks an explicit **Hypothesis Ladder**:
Suppose $H_1$ is *"a recent deployment broke checkout-service,"* $H_2$ is *"RDS connection pool exhaustion,"* and $H_3$ is *"a single tenant retry storm."*
Instead of searching only for confirming evidence, each child probe attempts to **falsify** its hypothesis. If the last deployment to `checkout-service` was three days ago and the spike started ten minutes ago, $H_1$ is marked **Ruled Out (with receipt)**.
And if the token or wall-clock budget expires before $H_2$ is confirmed across a second plane, the runtime forces an honest delivery at the budget cap: listing **Confirmed Signals**, **Ruled-Out Branches**, and **Next Recommended Probes**—never an invented root cause.

---

**Slide 11 — Diagram: The Hypothesis Ladder**

Treating ungrounded synthesis as an explicit **Hypothesis** rather than a **Verdict** is the single fastest way to earn on-call engineer trust.

---

**Slide 12 — Two Token Meters for Agent Trees (Never Mix Them!)**

When teams benchmark Single-Agent `ReAct` against Hierarchical `ReAcTree`, they often confuse two completely different token meters:
- **Meter 1** is the **Peak Prompt at Any Single Node** (`max_turn_tokens`), which determines whether a node blows the context window or suffers middle-of-context attention loss.
- **Meter 2** is the **Sum of Tokens Across the Entire Tree**, which includes the coordinator’s orchestration tax and determines your invoice.

When we ran a controlled bake-off across **six Model × Orchestration combinations** on production alert + log comparison workloads:
- For single-plane alerts, flat `ReAct` wins because you don’t pay the 25–40% coordinator orchestration tax.
- For multi-part investigations (alert triage + 24h/7d log comparison + deploy diff), **Hybrid `ReAcTree`** wins—keeping the parent’s peak context small while cutting wall-clock latency via parallel child workers.

---

**Slide 13 — Diagram: Orchestration Shapes Compared**

Measure both meters—plus wall-clock time and multi-plane accuracy—on a frozen prompt before choosing your orchestration shape.

---

**Slide 14 — The AI Agent Testing Pyramid: What Belongs in CI?**

How do you test a stochastic multi-agent system in CI/CD without waiting forty minutes or burning fifty dollars on every pull request?
You build the **AI Agent Testing Pyramid**:
1. **Layer 1 (Milliseconds, `$0`, Every PR Push):** Fast deterministic unit tests running against a `--stub-expert` model—testing input caps, loop detection, handoff brief bounds, JSON-RPC wire replay, and OPA Rego policies.
2. **Layer 2 (Seconds, `$0`, Every PR Push):** Deterministic contract assertions in Go—verifying that `Present` cited real `Gather` IDs, that the firing expression ran first, and that zero UUIDs were fabricated.
3. **Layer 3 (Minutes, Opt-in / Nightly):** Frozen-exam regression trials on saved incident snapshots and `AppWorld` benchmarks, evaluated by a **Separate Grader**.
4. **Layer 4 (Weekly):** Multi-run consistency (`pass@k`) and canary model bake-offs.

---

**Slide 15 — Diagram: The AI Agent Testing Pyramid**

Test every property at the cheapest, most deterministic layer that can answer the question.

---

**Slide 16 — Why the Grader Must Be Separate (And Deterministic First!)**

One final rule on evaluation: **never let an LLM judge grade prose fluency before deterministic contract checks inspect the evidence trace.**
In our pipeline, deterministic checks verify the tool path first. Only after the evidence contract passes does an out-of-band **Separate Grader** score the exported **Conversation Debug ZIP** (`manifest.json` + `execution.json`) against the incident rubric. A fluent answer with an empty evidence path gets an automatic zero.

---

**Slide 17 — Diagram: Separate Grader Architecture**

This prevents the classic failure mode where an agent skips tool calls, writes a beautiful hallucinated RCA, and charms a naive LLM-as-a-judge into a 5/5 score.

---

**Slide 18 — Five Takeaways & Open-Source Resources**

To recap our five takeaways:
1. Measure the alert’s firing expression first.
2. Prove, then narrate—enforce multi-plane evidence gates in Go code before allowing a root-cause verdict.
3. Match orchestration shape to task complexity (flat `ReAct` for 1-plane checks; `ReAcTree` for multi-plane digs).
4. Never reward raw "session efficiency" over grounded accuracy; demote unverified claims to Open Hypotheses at the budget cap.
5. Build the AI Agent Testing Pyramid with `--stub-expert` CI tests, deterministic contract checks, and a Separate Grader.

All ninety articles in our Go AI Agent series—plus our upstream PRs in `trpc-group/trpc-agent-go` and `StonyBrookNLP/appworld`—are available at `productionnotes.dev`. Thank you, and I’d be happy to take your questions!
