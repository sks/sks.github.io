# From Vibes to Verification Contracts: Stopping Autonomous SRE Agents from Hallucinating Root Causes with `ReAcTree` and Evidence-Gated Multi-Plane RCA

**Author:** Sabith K Soopy (Founding Principal Engineer, StackGen; `@sks`)  
**Target Venues:** Replay 2027 (Temporal) · Arc of AI 2027 · ACM-IEEE WIE Twin Cities 2027 · Visual Studio Live! & AI Live! 2027 · DevOpsDays 2027  
**Open-Source & Benchmark Artifacts:**
- **Upstream Agent Framework Contributions:** [`trpc-group/trpc-agent-go`](https://github.com/trpc-group/trpc-agent-go) (16+ merged PRs on telemetry, error propagation, memory, and cost attribution)
- **Academic Agent Benchmark Contributions:** [`StonyBrookNLP/appworld`](https://github.com/StonyBrookNLP/appworld) (ACL '24 Best Resource Paper — merged PRs `#217`, `#222`; open PRs `#219`, `#221`)
- **Engineering Monograph Series:** [`productionnotes.dev/blog/what-is-reactree/`](https://productionnotes.dev/blog/what-is-reactree/) · [`productionnotes.dev/blog/evidence-gated-multiplane-rca/`](https://productionnotes.dev/blog/evidence-gated-multiplane-rca/) · [`productionnotes.dev/blog/ai-agent-testing-pyramid/`](https://productionnotes.dev/blog/ai-agent-testing-pyramid/)

---

## Abstract

Autonomous Site Reliability Engineering (`SRE`) and incident-triage agents built on unconstrained flat `ReAct` (`Reason → Act → Observe`) loops exhibit four systemic failure modes during production incidents: (1) *first-noise anchoring* on an early warning log line without checking metric correlation, (2) *context window drowning* when multi-megabyte observability payloads and large Model Context Protocol (`MCP`) tool catalogs accumulate in a single trajectory, (3) *premature stopping* when a narrow initial time query returns empty results, and (4) *early guessing incentivized by "session efficiency" metrics* that reward fewer tool calls over multi-plane verification.

This paper presents a compound systems architecture implemented in Go that replaces unconstrained single-loop reasoning with **Evidence-Gated Multi-Plane Root Cause Analysis (`RCA`)** and hierarchical **`ReAcTree`** task decomposition (`Sequence`, `Parallel`, and `Fallback` control-flow nodes). We formalize the **Prove-Then-Narrate Verification Contract**: a fixed directed acyclic graph (`Plan → Gather → Structural Gate → Present`) in which deterministic Go gates verify that (a) the alert's exact firing expression was measured first, (b) candidate hypotheses walked an explicit falsification ladder across $\ge 2$ independent telemetry planes (metrics, logs, traces, and deployment diffs), and (c) uncorroborated claims at the token or wall-clock budget cap are automatically demoted from *Root-Cause Verdict* to *Open Hypothesis*. Furthermore, we document six production failure modes of hierarchical agent trees not covered in prior academic literature—child permission laundering, redacted placeholder leakage, episodic failure contamination, unbounded parallel fan-out, gate-only handoff amnesia, and duplicate worker spawns—alongside empirical findings from a 6-way Model $\times$ Orchestration benchmark and a 4-layer **AI Agent Testing Pyramid** featuring `--stub-expert` deterministic CI tests and an out-of-band **Separate Grader**.

---

## 1. Introduction: Why Free-Form ReAct Loops Fail at Production Incident Triage

Large language models excel at the *looks-right heuristic*: producing calm, authoritative, well-formatted incident postmortems regardless of whether the underlying diagnostic queries actually succeeded. In a flat `ReAct` loop, a single agent shares one context window across tool discovery, query formulation, raw payload ingestion, hypothesis falsification, and final narrative generation.

When evaluated against real production alerts spanning Prometheus metrics, Loki/ClickHouse logs, OpenTelemetry traces, and Kubernetes/Git deployment events, unconstrained `ReAct` loops fail for two structural reasons:

1. **Attention Dilution and Premature Termination:** When a single prompt trajectory accumulates $40\text{--}80\text{ KB}$ of noisy log lines or truncated JSON previews, models frequently abandon systematic hypothesis testing—either latching onto the first anomalous string in the log dump or declaring a telemetry plane "unavailable" after a single narrow-window query returns zero rows.
2. **Perverse Incentives in "Session Efficiency" Benchmarks:** Many industry agent leaderboards compute an efficiency score inversely proportional to tool-call count ($S_{\text{eff}} \propto 1 / N_{\text{tools}}$). In incident response, however, verifying a root cause across metrics, logs, and change history requires a minimum number of corroborating probes. Rewarding raw session brevity trains agents to skip cross-plane verification and jump straight to narrative synthesis.

---

## 2. Hierarchical `ReAcTree` Orchestration and Six Production Safeguards

### 2.1 Formalizing `ReAcTree` Control Flow in Go

Whereas `ReAct` executes a single linear trajectory $\tau = (r_1, a_1, o_1, \dots, r_k, a_k, o_k)$, **`ReAcTree`** models an investigation as a rooted tree $\mathcal{T} = (V, E)$ where internal parent nodes decompose goals into scoped child agent nodes governed by three control-flow combinators:
- **Sequence ($\text{Seq}(v_1, \dots, v_m)$):** Executes child subgoals serially, passing promoted entity identifiers from $v_i$ to $v_{i+1}$.
- **Parallel ($\text{Par}(v_1 \parallel \dots \parallel v_m)$):** Executes independent falsification probes concurrently under a bounded goroutine semaphore and per-branch context deadline, joining their structured evidence receipts at the parent.
- **Fallback ($\text{Fall}(v_1 \triangleright v_2)$):** Attempts primary diagnostic path $v_1$ (e.g., querying pre-aggregated golden metrics) and falls back to $v_2$ (e.g., raw span/log aggregation) only if $v_1$ returns insufficient signal.

### 2.2 Six Production Bugs in Hierarchical Agent Trees (And Their Fixes)

Deploying `ReAcTree` in an enterprise Go runtime exposed six systems engineering defects that do not appear in single-tenant academic benchmarks:

| # | Defect Class | Root Cause in Naive Multi-Agent Trees | Production Fix in Our Go Agent Runtime |
| :-: | :--- | :--- | :--- |
| **1** | **Child Permission Laundering** | Parent agent bypasses tool restrictions by instructing a dynamically spawned child agent to run `run_shell`. | Enforce monotonic permission narrowing $\mathcal{P}(c) \subseteq \mathcal{P}(p)$ and bind child spawns to immutable **Typed Subagent Archetypes** (`explore`, `task`, `code-review`). |
| **2** | **Redacted Placeholder Leakage** | PII/secret redaction middleware replaces an internal IP with `[REDACTED_IP_1]` in shared memory; child agent queries `LogQL` for literal `"[REDACTED_IP_1]"`. | Add an explicit **Entity Promotion Step** between sequential branches that resolves canonical non-sensitive identifiers (`pod_uid`, `trace_id`, internal RFC1918 correlation keys) before templating child tool arguments. |
| **3** | **Episodic Failure Contamination** | A child agent's failed query chain is saved into vector memory and later retrieved by a new session as a "recommended procedure." | **`Pensieve` Four-Tier Memory:** Separate task-scoped *Working Memory*, outcome-labeled *Episodic Memory* (storing failed attempts via verbal Reflexion summaries rather than raw transcripts), cross-session *Notes*, and validated *Skills*. |
| **4** | **Unbounded Parallel Fan-Out** | Parent planner spawns $12+$ parallel log-search subagents during an outage, saturating ClickHouse/Loki connection pools. | Enforce a per-session concurrency semaphore (`MaxParallelChildren = 4`) and per-branch `context.WithTimeout` cancellation with partial-receipt salvage. |
| **5** | **Gate-Only Handoff Amnesia** | A verification gate node emits `{ "status": "FINISH" }` to the `Present` node without forwarding the `Gather` evidence map, causing `Present` to write *"Inconclusive."* | **State-Merging DAG Edges:** Wire `Present` to receive the union of the `Gather` evidence ledger and the `Gate` verdict ($\text{Input}_{\text{Present}} = \mathcal{E}_{\text{Gather}} \cup \text{Decision}_{\text{Gate}}$). |
| **6** | **Duplicate Worker Spawns & One-Shot Amnesia** | Parent spawns 3 identical subagents to ask follow-up questions about the same subsystem because one-shot subagents terminate after Turn 0. | **Reuse-First Handoff Gate** + **Stateful `running → idle` Subagent Lifecycle** (`write_agent(id, msg)` and `read_agent(id, since_turn=k)`), preserving the child's KV cache across turns. |

---

## 3. Prove, Then Narrate: The Evidence-Gated Multi-Plane RCA Contract

To prevent the LLM from narrating an unverified root cause, we embed `ReAcTree` branches inside a deterministic 4-stage Directed Acyclic Graph (`DAG`) where Go code—not a model prompt—controls stage transitions:

### 3.1 Stage 1: Measure the Firing Expression First & Correlate Prior Sessions

Before any log or code search is permitted, the intake router extracts the structured alert payload and enforces two pre-flight gates:
1. **Firing-Expression Verification Gate:** Re-executes the alert's exact firing query $Q_{\text{alert}}$ across $[t_{\text{alert}} - 30\text{m}, t_{\text{alert}} + 10\text{m}]$ to confirm active breach duration and extract the top-$k$ contributing label tuples (e.g., `service="checkout"`, `pod="checkout-7d9f8"`).
2. **Prior-Session Correlation Gate:** Queries recent incident episodes for matching `(alert_fingerprint, dominant_entity)` tuples within a configurable lookback window to reuse verified findings rather than re-running redundant probes.

### 3.2 Stage 2 & 3: The Hypothesis Ladder and Multi-Plane Structural Gate

Let $\mathcal{H} = \{H_1, \dots, H_m\}$ ($m \ge 2$) be the set of candidate root-cause hypotheses generated at the end of Stage 1, and let $\Pi = \{ \pi_{\text{metrics}}, \pi_{\text{logs}}, \pi_{\text{traces}}, \pi_{\text{changes}} \}$ be the four canonical telemetry planes. Each gather branch records typed receipts $r = \langle \pi, \text{tool\_call\_id}, \text{entity\_id}, \text{timestamp}, \text{observation}, \text{polarity} \rangle$, where $\text{polarity} \in \{ \text{corroborates}(H_i), \text{falsifies}(H_i) \}$.

The deterministic Go **Structural Gate** evaluates each hypothesis $H_i$ before permitting transition to the `Present` stage:

$$\text{Status}(H_i) = \begin{cases} \text{RuledOut} & \text{if } \exists r \in \mathcal{R}: r.\text{polarity} = \text{falsifies}(H_i) \\ \text{VerifiedVerdict} & \text{if } \neg\text{RuledOut}(H_i) \land \left| \{ r.\pi \mid r \in \mathcal{R}, r.\text{polarity} = \text{corroborates}(H_i) \} \right| \ge 2 \\ \text{OpenHypothesis} & \text{otherwise} \end{cases}$$

Crucially, if a session reaches its token budget or wall-clock deadline with $|\{\pi\}| < 2$ corroborating planes, the runtime **forbids emitting a `VerifiedVerdict`** and instead renders a structured **Budget-Cap Handoff Report** enumerating confirmed metric signals, explicitly ruled-out hypotheses (with falsifying receipts), and open hypotheses with the exact next query to run.

---

## 4. Empirical Evaluation: Two Token Meters and the 6-Combo Bake-Off

Evaluating hierarchical vs. single-agent architectures requires tracking two distinct cost metrics:
1. **Peak Node Context ($\max_{v \in V} \text{Tokens}_{\text{prompt}}(v)$):** Governs context-window overflow and attention degradation within any single model turn.
2. **Cumulative Tree Cost ($\sum_{v \in V} \text{Tokens}_{\text{total}}(v)$):** Includes the parent coordinator's **orchestration tax** and governs total monetary spend.

In our controlled benchmark across 6 Model $\times$ Orchestration combinations on a dual-part production observability workload (Part A: live alert triage; Part B: 24-hour vs. 7-day baseline log anomaly comparison):
- On **single-plane, bounded queries**, a flat **Single-Agent `ReAct`** loop achieved equivalent accuracy at $28\text{--}38\%$ lower cumulative token cost and lower latency by avoiding coordinator turn overhead.
- On **multi-plane, noisy-payload investigations**, **Hybrid `ReAcTree`** (a smart planner able to execute cheap direct probes while delegating heavy multi-window LogQL comparisons to parallel child workers) prevented parent context overflow, reduced peak prompt size per node by $>50\%$, and achieved the highest verified evidence-completeness score.

---

## 5. The AI Agent Testing Pyramid and Separate-Grader Verification

To prevent regression flakes in CI/CD while maintaining strict verification standards, we structure evaluation into a four-layer pyramid:

| Layer | Runtime & Trigger | Verification Mechanism |
|---|---|---|
| **Layer 1: Fast Deterministic Harness Tests** | $<50\text{ ms}$ · Every Git push (`$0`) | Runs Go runtime against `--stub-expert` deterministic responders; tests loop salvage, budget caps, handoff bounds, AHP JSON-RPC replay, and `opa test` fixtures. |
| **Layer 2: Deterministic Contract Assertions** | $<2\text{ s}$ · Every PR (`$0`) | Code-level assertions on execution traces: verifies `Q_alert` ran before log tools, every entity/trace ID cited in `Present` exists in `Gather` tool outputs, and no uncorroborated `VerifiedVerdict` passed the gate. |
| **Layer 3: Frozen-Exam Regression Suite** | $2\text{--}5\text{ min}$ · Nightly / Opt-in PR | Executes against frozen multi-plane incident fixtures and local `StonyBrookNLP/appworld` environments; exports a single **Conversation Debug ZIP** (`manifest.json`, `execution.json`, `subscribe-events.ndjson`) scored by an out-of-band **Separate Grader**. |
| **Layer 4: Canary & Multi-Run Consistency (`pass@k`)** | Weekly Scheduled | Evaluates variance across $k$ repeated trials (`pass@k`), model upgrades, and supervised end-to-end learning loops. |

---

## References

1. Sabith K Soopy, *"What Is ReAcTree? Hierarchical Agent Trees for Long-Horizon Work,"* and *"ReAcTree Bugs We Hit in Production,"* Production Notes (`productionnotes.dev`), June–September 2026. [https://productionnotes.dev/blog/what-is-reactree/](https://productionnotes.dev/blog/what-is-reactree/)
2. Sabith K Soopy, *"Evidence-Gated RCA — Prove, Then Narrate,"* Production Notes, July 2026. [https://productionnotes.dev/blog/evidence-gated-multiplane-rca/](https://productionnotes.dev/blog/evidence-gated-multiplane-rca/)
3. Sabith K Soopy, *"The AI Agent Testing Pyramid: What Belongs in CI?"* and *"Why the Grader Must Be Separate,"* Production Notes, October 2026. [https://productionnotes.dev/blog/ai-agent-testing-pyramid/](https://productionnotes.dev/blog/ai-agent-testing-pyramid/)
4. Jae-Woo Choi et al., *"ReAcTree: Hierarchical LLM Agent Trees with Control Flow for Long-Horizon Task Planning,"* arXiv:2511.02424. [https://arxiv.org/abs/2511.02424](https://arxiv.org/abs/2511.02424)
5. Harsh Trivedi et al., *"AppWorld: A Controllable World of Apps and People for Benchmarking Interactive Coding Agents,"* ACL 2024 (Best Resource Paper). [https://github.com/StonyBrookNLP/appworld](https://github.com/StonyBrookNLP/appworld)
