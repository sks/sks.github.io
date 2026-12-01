---
marp: true
theme: production-notes
title: "From Vibes to Verification Contracts: ReAcTree & Evidence-Gated Multi-Plane RCA"
description: "Stopping Autonomous SRE Agents from Hallucinating Root Causes with ReAcTree and Evidence-Gated Multi-Plane RCA — Replay 2027 / Arc of AI / ACM-IEEE / VS Live 2027"
size: 16:9
paginate: true
footer: 'Sabith K Soopy · productionnotes.dev · trpc-agent-go · StonyBrookNLP/appworld'
---

<!-- _class: title-slide -->

# From Vibes to Verification Contracts

## Stopping Autonomous SRE Agents from Hallucinating Root Causes with `ReAcTree` and Evidence-Gated Multi-Plane RCA

Sabith K Soopy · Founding Principal Engineer, StackGen  
Replay 2027 (Temporal) · Arc of AI · ACM-IEEE Twin Cities · Visual Studio Live! · DevOpsDays 2027

<!-- SPEAKER 0:45 — Open with the 3 AM problem: fluent RCA prose vs verified multi-plane receipts -->

---

## Why Naive ReAct Agents Fail at 3 AM Incident Triage

When a production alert fires, a flat single-agent `ReAct` loop (`Reason → Act → Observe → Repeat`) fails in four predictable ways:

1. **First-Noise Anchoring:** Latches onto the first scary-looking `WARN` log line and writes a confident root-cause story without checking if the alert metric actually correlates
2. **Context Drowning:** Stuffing PromQL, LogQL, trace spans, and Git diffs into one flat trajectory overflows context and buries the signal
3. **Premature Stopping:** Sees an empty 5-minute query window, concludes *"no errors found,"* and closes the ticket before widening the time horizon
4. **The "Session Efficiency" Trap:** Naive evals reward *fewer tool calls* — accidentally training agents to **guess early rather than verify**!

<!-- SPEAKER 1:05 — Explain why rewarding "session efficiency" trains agents to skip verification -->

---

## Rule 1: Measure the Firing Expression First

Before an SRE agent searches logs or blames a recent deployment, it must verify **what actually woke up PagerDuty**:

- **Extract the alert's exact firing expression** (PromQL / LogQL / SLO burn query)
- **Re-execute over `[t_alert - 30m, t_alert + 10m]`:**
  - Is the spike still active or already self-healed?
  - Which exact pod, tenant, or endpoint label dominates the numerator?
- **Correlate Prior Sessions Gate:** Check if the same alert signature was triaged in the last 24h before launching duplicate worker trees

Never investigate a rumor when you can measure the firing expression.

<!-- SPEAKER 0:55 — Walk the first gate: measure the firing expression and correlate prior sessions -->

---

![w:900](../../assets/images/diagrams/aug-runtime/alert-rule-first.svg)

<!-- SPEAKER 0:45 — Diagram: Alert payload -> Extract firing expression -> Pin dominant labels before log hunting -->

---

## From Flat `ReAct` to Hierarchical `ReAcTree`

**`ReAct` is the loop; `ReAcTree` is the tree of loops** with explicit control flow:

<div class="columns">

<div>

### Flat `ReAct` Loop

- 1 agent, 1 context window
- All tool catalogs (60+ MCP tools) & megabyte outputs compete for attention
- Linear execution: slow wall-clock time on multi-plane incidents

</div>

<div>

### Hierarchical `ReAcTree`

- Parent decomposes subgoals into scoped child nodes
- Three control flows: **Sequence (`A → B`)**, **Parallel (`A ∥ B`)**, **Fallback (`A  else B`)**
- Isolates noisy LogQL digs in child contexts; parent receives structured receipts

</div>

</div>

<!-- SPEAKER 1:05 — Contrast flat ReAct vs hierarchical ReAcTree with Sequence, Parallel, and Fallback nodes -->

---

![w:920](../../assets/images/diagrams/sept/reactree.svg)

<!-- SPEAKER 0:45 — Visual tree: Parent orchestrator -> Parallel Metrics / Logs / Change branches -> Evidence synthesis -->

---

## Six Production Bugs the `ReAcTree` Paper Didn't Warn You About

Implementing hierarchical agent trees in a production Go runtime exposed six real systems bugs:

| Bug in Production | What Went Wrong | Our Go Runtime Fix |
|-------------------|-----------------|--------------------|
| **1. Child Permission Laundering** | Parent delegated forbidden command to child | Enforce $\text{ChildPerms} \subseteq \text{ParentPerms}$ + typed archetypes |
| **2. Redacted Placeholder Leakage** | Child passed `[REDACTED_IP]` into next PromQL filter | Explicit **Promotion Step** of canonical entity IDs |
| **3. Failure Contamination in Memory** | Failed child branch saved as "how to debug X" | Separate failed episode reflection from verified skills (`Pensieve`) |
| **4. Unbounded Parallel Fan-Out** | 12 concurrent children DDOSed Loki/ClickHouse | Bounded semaphore + per-branch cancellation deadlines |
| **5. Gate-Only Handoff Amnesia** | Gate passed `"FINISH"` token without gather facts | Merge **Gather Receipts + Gate Decision** into Present node |
| **6. Duplicate Worker Spawns** | Planner re-spawned same log check 3 times | **Reuse-First Handoff Gate** + stateful `idle` subagents |

<!-- SPEAKER 1:15 — This table is pure production gold: 6 bugs you only hit when running agent trees in production -->

---

## Prove, Then Narrate: Evidence-Gated Multi-Plane RCA

Models excel at the *looks-right heuristic* — writing senior-sounding postmortems from zero facts.  
We wrap model reasoning inside a **Fixed Verification DAG** enforced by Go code:

| Stage | Allowed Actions | Deterministic Exit Contract (Go Gate) |
|-------|-----------------|---------------------------------------|
| **1. Plan & Scope** | Parse alert schema, check prior sessions, build Hypothesis Ladder | **Root-cause claims forbidden**; must output $\ge 2$ falsifiable hypotheses |
| **2. Gather Evidence** | Parallel probes across Metrics, Logs, Traces, and Deploy/Config Diffs | Must commit machine-checkable receipts (`trace_id`, metric delta, log line) |
| **3. Structural Gate** | Go code inspects committed receipts (not prose!) | Demotes uncorroborated claims from **Verdict** to **Open Hypothesis** |
| **4. Present** | Synthesize human summary + machine appendix | Every claim must cite a committed Gather receipt |

<!-- SPEAKER 1:10 — Emphasize: Go owns the pass/fail gate; the LLM is only allowed to narrate after receipts are committed -->

---

![w:920](../../assets/images/diagrams/july-workflows/evidence-gated-rca.svg)

<!-- SPEAKER 0:50 — Point out why Presentation receives BOTH the Gate decision AND the Gather evidence state -->

---

## The Hypothesis Ladder: Falsify Before You Conclude

How do senior human SREs avoid confirmation bias? They walk a **Hypothesis Ladder**:

1. **Formulate candidate hypotheses** ($H_1$: recent deploy regression, $H_2$: upstream DB connection pool saturation, $H_3$: noisy-neighbor tenant traffic spike)
2. **Run falsifying probes across planes:**
   - If $H_1$ claims a deploy caused the spike at `14:20Z`, check deployment timestamps — if the last deploy was 3 days ago, **$H_1$ is falsified**
3. **Require Multi-Plane Corroboration ($\ge 2$ independent planes)** to promote $H_i$ to a **Root-Cause Verdict**
4. **Honest Fallback at the Budget Cap:** If the token/time budget expires with only 1 plane checked, report **Ruled-Out Branches + Remaining Unknowns** — never invent a verdict!

<!-- SPEAKER 1:05 — Explain why "Ungrounded synthesis must stay labeled as a Hypothesis, never a Verdict" -->

---

![w:900](../../assets/images/diagrams/july-investigation/hypothesis-ladder.svg)

<!-- SPEAKER 0:40 — Walk the Hypothesis Ladder diagram -->

---

## Two Token Meters for Agent Trees (Never Mix Them!)

When evaluating Single-Agent `ReAct` vs. Hierarchical `ReAcTree`, teams often measure the wrong token counter:

| Cost Meter | What It Measures | Why It Matters |
|------------|------------------|----------------|
| **Meter 1: Peak Prompt at Any Single Node** | Largest single context window (`max_turn_tokens`) | Determines whether a node overflows context or hits needle-in-a-haystack degradation |
| **Meter 2: Sum of Tokens Across the Tree** | Total billed tokens ($\sum_{\text{nodes}} \text{tokens}$) + Orchestration Tax | Determines actual dollar cost of the investigation |

**Benchmark finding across 6 Model × Orchestration Combos:**
- Simple 1-plane alerts: **Single-Agent wins** (avoids the 25–40% coordinator orchestration tax)
- Multi-plane incidents (Alert + 24h/7d Log Compare + Deploy Diff): **`ReAcTree` Hybrid Plan wins** — keeping parent context clean while parallelizing slow probes

<!-- SPEAKER 1:05 — Crucial empirical insight from our 6-combo benchmark: when to use flat ReAct vs ReAcTree -->

---

![w:900](../../assets/images/diagrams/aug-runtime/orchestration-shapes.svg)

<!-- SPEAKER 0:40 — Single-agent vs Planner-Worker vs Hybrid ReAcTree shapes -->

---

## The AI Agent Testing Pyramid: What Belongs in CI?

Live end-to-end LLM evaluations are slow, expensive, and flaky. We organize agent verification into a **4-Layer Testing Pyramid**:

| Pyramid Layer | Execution Speed & Cost | What It Verifies in CI |
|---------------|------------------------|------------------------|
| **1. Fast Deterministic Unit Tests (`--stub-expert`)** | Milliseconds · `$0` (Every PR push) | Input caps, loop detection, handoff brief bounds, JSON-RPC wire replay, OPA Rego rules |
| **2. Deterministic Contract Assertions** | Seconds · `$0` (Every PR push) | Did Present cite real Gather IDs? Did the firing expression run first? Zero fabricated UUIDs |
| **3. Frozen-Exam Regression Trials** | Minutes · Opt-in / Nightly | Fixed incident fixtures (`AppWorld` / synthetic OTel traces) graded by a **Separate Grader** |
| **4. Weekly Exploratory & Canary Evals** | Scheduled · Weekly | Consistency across $k$ runs (`pass@k`), new model bake-offs, supervised E2E learning loops |

<!-- SPEAKER 1:10 — Walk from the fast stubbed base up to separate-grader frozen exams -->

---

![w:900](../../assets/images/diagrams/oct/test-pyramid.svg)

<!-- SPEAKER 0:40 — Visual of the AI Agent Testing Pyramid -->

---

## Why the Grader Must Be Separate (And Deterministic First!)

Never ask the investigating agent to grade its own homework — and never use an LLM judge when a deterministic check can answer the question:

<div class="columns">

<div>

### Deterministic Contract Checks (Run First)

- Did the agent call the alert's metric tool?
- Does every cited `trace_id` or pod name exist in the tool output transcript?
- Did it finish within the token & loop budget?

</div>

<div>

### Separate Grader Pipeline (Run Second)

- Runs out-of-band on the exported **Conversation Debug ZIP** (`manifest.json` + `execution.json`)
- Grades hypothesis falsification quality & clarity against a golden rubric
- Cannot be sweet-talked by fluent prose if deterministic evidence checks failed!

</div>

</div>

<!-- SPEAKER 0:55 — Explain why a high LLM-judge score with an empty evidence path is a failed eval -->

---

![w:900](../../assets/images/diagrams/oct/separate-grader.svg)

<!-- SPEAKER 0:40 — Separate grader reading the conversation artifact alongside deterministic checks -->

---

## Five Takeaways to Stop SRE Agent Hallucinations

1. **Measure the firing expression first** — verify the alert signal and dominant labels before hunting through logs
2. **Prove, then narrate** — use a fixed verification DAG where Go code enforces multi-plane evidence gates before the LLM can emit a verdict
3. **Match orchestration shape to task complexity** — use flat `ReAct` for 1-plane queries and `ReAcTree` (`Sequence` / `Parallel` / `Fallback`) for multi-plane incidents
4. **Never reward raw "session efficiency" over accuracy** — demote uncorroborated claims to **Open Hypotheses** at the budget cap
5. **Build the AI Agent Testing Pyramid** — run `--stub-expert` and deterministic contract assertions on every PR, and use a **Separate Grader** for live trials

<!-- SPEAKER 0:55 — Hold for screenshot; 5 actionable rules for autonomous SRE & durable workflow builders -->

---

<!-- _class: title-slide -->

# Thank You & Open-Source Resources

**90-Part Go AI Agent Engineering Series:** [productionnotes.dev](https://productionnotes.dev/)  
**Key Essays:** [What Is ReAcTree?](/blog/what-is-reactree/) · [Evidence-Gated Multi-Plane RCA](/blog/evidence-gated-multiplane-rca/) · [The AI Agent Testing Pyramid](/blog/ai-agent-testing-pyramid/)  
**Upstream Contributions:** `trpc-group/trpc-agent-go` (16+ merged PRs) · `StonyBrookNLP/appworld` (ACL '24 Best Resource Paper benchmark)  
**CNCF Blog Feature:** [cncf.io/blog — Observability for AI Agents](https://www.cncf.io/blog/2026/08/04/you-cant-debug-what-you-cant-see-observability-for-ai-agents/)

Sabith K Soopy · [@sks](https://github.com/sks) · Founding Principal Engineer, StackGen

<!-- SPEAKER 0:30 — Thank audience and invite questions -->
