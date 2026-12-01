# Speaker Notes & Multi-Conference CFP Package — Talk D: `ReAcTree` & Evidence-Gated Multi-Plane RCA

- **Canonical Talk Directory:** [`talks/reactree-evidence-gated-rca-2027/`](/Users/sabithks/src/github.com/sks/sks.github.io/talks/reactree-evidence-gated-rca-2027)
- **Open-Source Upstream Ties:** `trpc-group/trpc-agent-go` (16+ merged PRs) · `StonyBrookNLP/appworld` (2 merged + 2 open PRs in ACL '24 Best Resource Paper benchmark)
- **Target Open Conference CFPs (Sorted by Deadline):**
  1. **Dec 14, 2026:** **Visual Studio Live! & AI Live! 2027** (Microsoft HQ, Redmond, WA) — [sessionize.com/VSLAILMSHQ27](https://sessionize.com/VSLAILMSHQ27/)
  2. **Dec 18, 2026:** **Arc of AI 2027** (Austin, TX) — [arcofai.com/cfp](https://www.arcofai.com/cfp)
  3. **Dec 31, 2026:** **ACM-IEEE WIE Twin Cities: Enterprise Systems & Platforms in the AI Era** (Online — ACM-IEEE Co-Sponsored) — [sessionize.com/acm-ieee-wie-twin-cities](https://sessionize.com/acm-ieee-wie-twin-cities/)
  4. **Jan 1 / 19 / 31, 2027:** **DevOpsDays Raleigh / Atlanta / Nashville 2027** — [devopsdays.org/events/2027-raleigh/propose](https://devopsdays.org/events/2027-raleigh/propose/)
  5. **Jan 31, 2027:** **Replay 2027** (Temporal's Flagship Conference, San Francisco, CA) — [sessionize.com/replay-2027](https://sessionize.com/replay-2027/)

---

## 1. Ready-to-Paste CFP Submissions Tailored by Conference Track

### Variant A — Durable Execution & Stateful Workflows Track (`Replay 2027` — Temporal Flagship Conference)
* **Title:** *Durable Autonomous SRE Agents in Go: Hierarchical `ReAcTree` Workflows, Interrupt-Safe Tool Gates, and Evidence-Gated Multi-Plane RCA*
* **Abstract (Copy-Paste):**
  > When an alert fires at 3 AM, an autonomous incident-investigation agent cannot be a brittle, single-turn chat loop that loses state on a tool timeout or hallucinates a root cause from the first noisy log line it encounters. Production incident triage is inherently a long-running, multi-stage durable workflow spanning metrics, logs, traces, deployment diffs, and human-on-the-loop (HITL) approval gates.
  >
  > In this session, we share hard-won lessons from building and evaluating enterprise SRE agents in Go. We show how to structure incident investigations as deterministic state machines combining `ReAcTree` (hierarchical task decomposition with sequence, parallel, and fallback branches) and Evidence-Gated Multi-Plane Root Cause Analysis (RCA). We walk through six production failure modes of multi-agent trees—including child permission laundering, redacted placeholder leakage across parallel branches, gate-only handoff amnesia, and mid-run budget preemption—and show how structural Go verification gates force agents to measure the alert's firing expression first, walk a falsifiable Hypothesis Ladder, and deliver partial verified receipts at the budget cap rather than an invented narrative.

### Variant B — AI Engineering, Agent Architectures & Evaluation Track (`Arc of AI 2027`, `Visual Studio Live! & AI Live! 2027`, `ACM-IEEE WIE Twin Cities 2027`)
* **Title:** *From Vibes to Verification Contracts: Stopping Autonomous SRE Agents from Hallucinating Root Causes with `ReAcTree` and Evidence-Gated Multi-Plane RCA*
* **Abstract (Copy-Paste):**
  > When an alert fires at 3 AM, naive flat-loop ReAct agents frequently anchor on the first noisy log line they encounter and synthesize a plausible-sounding—but completely wrong—root cause analysis (RCA). Worse, common evaluation benchmarks reward "session efficiency" (fewer tool calls), inadvertently training agents to guess early rather than verify across telemetry planes.
  >
  > This talk shares hard-won production lessons from building and evaluating enterprise SRE AI agents in Go (backed by 16+ merged upstream contributions to `trpc-group/trpc-agent-go` and evaluation harness patches in `StonyBrookNLP/appworld`). We introduce `ReAcTree` (hierarchical task decomposition with explicit hypothesis ladders) and Evidence-Gated Multi-Plane RCA—an execution contract that requires an agent to measure the alert's firing expression first, correlate prior incident sessions, and collect corroborating receipts across metrics, logs, traces, and deployment diffs before promoting a hypothesis to a verdict. Finally, we walk through the AI Agent Testing Pyramid, showing why `--stub-expert` unit tests, deterministic contract assertions, and separate grader pipelines outperform naive LLM-as-a-judge scores.

### Variant C — SRE / DevOps / Incident Management Track (`DevOpsDays Raleigh / Atlanta / Nashville 2027`, `Conf42 SRE 2027`)
* **Title:** *Prove, Then Narrate: Why On-Call Engineers Don't Trust AI Root-Cause Summaries (And How Evidence-Gated Multi-Plane RCA Fixes It)*
* **Abstract (Copy-Paste):**
  > Every SRE team that has trialed an AI incident-response bot has experienced the same 3 AM betrayal: the bot posts a calm, senior-sounding root-cause summary blaming Service A, only for the on-call engineer to discover that Service A's metrics were green and the agent never even checked the alert's firing PromQL expression.
  >
  > In this talk, we unpack why free-form LLM reasoning loops fail on production telemetry and how we re-engineered our Go incident-triage runtime around a strict rule: **Prove, Then Narrate**. We cover measuring the firing expression first, isolating noisy log searches inside hierarchical `ReAcTree` worker branches, enforcing deterministic Go gates that demote uncorroborated claims from "Verdict" to "Open Hypothesis," and packaging the entire multi-step investigation into a single reproducible Debug ZIP for post-incident review.

---

## 2. Block Timing Breakdown (Adaptable to 20-Min, 30-Min, and 45-Min Slots)

| Slides | Section | 20-Min Slot | 30-Min Slot | 45-Min Slot |
| :---: | :--- | :---: | :---: | :---: |
| **1–3** | Hook: 4 Failure Modes of Flat ReAct at 3 AM + Measure Firing Expression First | `03:00` | `04:30` | `07:00` |
| **4–6** | Flat `ReAct` vs. Hierarchical `ReAcTree` + 6 Production Bugs We Hit | `03:30` | `05:30` | `08:30` |
| **7–10** | Prove, Then Narrate: Fixed Verification DAG & The Hypothesis Ladder | `04:30` | `06:30` | `10:00` |
| **11–12** | Two Token Meters for Agent Trees & 6-Combo Benchmark Findings | `02:30` | `04:00` | `06:00` |
| **13–16** | The AI Agent Testing Pyramid & Why the Grader Must Be Separate | `03:30` | `05:30` | `08:30` |
| **17–18** | 5 Monday Takeaways & Open-Source References | `01:30` | `02:00` | `03:00` |
| **Total** | **Spoken Presentation + Q&A Buffer** | **`18:30` (+1.5m)** | **`28:00` (+2m)** | **`43:00` (+2m)** |
