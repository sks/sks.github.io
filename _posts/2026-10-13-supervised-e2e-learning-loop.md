---
layout: post
title: "Supervised E2E Learning Loop for AI Agents: Two Loops, a Closure Checklist and 8 Blind Spots"
date: 2026-10-13 10:00:00 -0700
last_modified_at: 2026-12-04 10:00:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 78
description: "How to make an AI agent test suite stronger over time: separate coverage and failure loops, close findings only on evidence, and fix the 8 bookkeeping blind spots that keep loops open."
image: /assets/images/diagrams/oct/supervised-e2e-loop.svg
tags: [ai-agents, evaluation, testing, ci-cd, reliability, aiden]
permalink: /blog/supervised-e2e-learning-loop/
faqs:
  - question: "What is a supervised E2E learning loop for AI agents?"
    answer: "A feedback system where scheduled tests and product changes produce coverage or fix proposals, and humans review, implement, merge, deploy when needed, and re-assert. Automation proposes; people close."
  - question: "Does an agent-opened draft PR close the E2E loop?"
    answer: "No. A draft is an intermediate proposal. Closure needs a human disposition, runnable assertions, checks that actually run, and post-change verification against the intended revision."
  - question: "How does this relate to the AI agent testing pyramid?"
    answer: "The pyramid places cheap checks under costly live trials. The learning loop sits above that: it uses cadence tiers to turn new product behavior and observed failures into better coverage over time."
  - question: "Should E2E agents auto-merge fixes?"
    answer: "Not in this setup. Auto-merge and unattended deploy skip ownership, risk judgment, and the deploy-to-verify join that makes a finding durable."
  - question: "When is an E2E finding actually closed?"
    answer: "When scope and evidence limits are recorded, a human has made a disposition, runnable assertions exist, required checks actually executed, the fixed revision is observed on the target environment, and the post-change run passes the specific assertion."
---

Last week we tightened [CI honesty for AI agent evals](/blog/ai-agent-evals-cicd-flakes/): missing tasks fail, retries stay visible, trial IDs match traces. That stops a green build from lying about the current suite. It does not answer whether the suite got stronger after the run.

We once treated a green nightly and a freshly opened draft PR as proof the suite had learned. The draft held a plan. The job that proposed a fix closed its own candidate during cleanup. Nothing new ran on the next cadence. The pyramid still caught some regressions. It did not get stronger.

A *supervised end-to-end (E2E) learning loop* turns two inputs into better coverage: product changes that need asserts, and observed failures that need a product or test fix. Automation gathers evidence and drafts proposals. Humans review, implement, merge, deploy when the product changed, and re-assert. A created PR is an intermediate result, not proof the loop closed.

**Key takeaways**

- Keep a [cost-tiered pyramid](/blog/ai-agent-testing-pyramid/) for diagnosis; add a supervised loop so the suite improves.
- Draft coverage plans and fix candidates are proposals, not coverage.
- The loop stays open if work is plan-only, cleaned up unread, skipped, or never verified on the live revision.
{: .key-takeaways}

---

![Product changes and runtime evidence feed draft PRs; humans merge tests and deploy fixes so the next cadence can prove them](/assets/images/diagrams/oct/supervised-e2e-loop.svg)

*Solid path: propose → review → merge → prove. Dashed return edges are what make it a loop.*

## What a supervised loop adds to the pyramid

The [testing pyramid](/blog/ai-agent-testing-pyramid/) answers where a check belongs. Fast stubbed bounds and contract checks run often. Live trials stay few. That split matches [Ham Vocke's practical test pyramid](https://martinfowler.com/articles/practical-test-pyramid.html) and the agent-specific framing in [Block's Testing Pyramid for AI Agents](https://engineering.block.xyz/blog/testing-pyramid-for-ai-agents): keep expensive probabilistic work off the default merge path.

The [AWS Agentic AI Lens](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentops06-bp01.html) makes the same point in ops language. Unit and integration layers stay fast; end-to-end and shadow work stay deliberate. It also says the pyramid gets stronger over time only if the suite grows with production failures. That growth step is the learning loop.

Cadence still matters for cost. In this setup, merge-tier work stays cheap with selective live smoke. Nightly runs mid-cost integration and journey suites. Weekly work holds longer investigations and soak. That layering is the pyramid applied to wall-clock and token spend.

The learning loop asks a different question: after the suite runs, did anything durable get better? Without it, teams accumulate draft plans, closed-by-cleanup fix candidates, and green jobs that skipped the scenarios that mattered.

## Draft is not closed

| Result | What it proves | What it does not prove |
|--------|----------------|------------------------|
| Draft coverage plan | Someone noticed a possible gap | Executable positive and negative asserts exist |
| Draft fix PR | Proposal capability ran | The fix merged, deployed, and re-asserted |
| Green job conclusion | Workflow finished | Every required scenario executed |
| `todo` or plan-only merge | Intent was recorded | The next cadence ran a real assertion |

Treat “no gap found in the inspected scope” the same way. It is a scoped negative, not a claim of complete organizational coverage.

Industry practice is catching up to that distinction. [Applause's 2026 functional testing report](https://www.applause.com/state-of-digital-quality-2026/functional-testing-report/) still puts human judgment near the center of functional quality, including review of AI-generated tests and intent. Automation that “heals” a failing check by changing what it asserts is the opposite of a closed loop.

## How to wire a supervised loop

1. Keep pyramid layers and [fail missing baseline tasks](/blog/ai-agent-evals-cicd-flakes/) so green means something.
2. Separate product-change scanning from failure review. They have different windows and owners ([two loops](#two-loops-coverage-and-failures)).
3. Retain coverage proposals long enough for humans to adopt them. Do not confuse proposal-smoke cleanup with a review queue.
4. Require runnable asserts before calling a gap closed. Plans help; they are not tests.
5. After a product merge, observe the exact revision on the intended environment, then run the specific assertion.
6. Record scope limits, unknowns, and dispositions so the next run does not pay for the same investigation again.

A pyramid stops known regressions at the cheapest useful layer. A supervised learning loop is how the suite earns new layers without pretending the agent can merge and deploy on its own.

---

## Two loops: coverage and failures

Pointing one daily job at "make the tests smarter" hides which part failed: did automation miss a new feature, or fail to fix an old test? Split it.

![Loop A scans commits into coverage asserts; Loop B correlates failures into fixes and verification](/assets/images/diagrams/oct/e2e-coverage-vs-failure.svg)

*Two paths share a human gate. Conflating them creates blind spots.*

| | Loop A: coverage | Loop B: failures |
|---|---|---|
| Input | Recent product commits (excluding the test tree) | Failures, timeouts and cancellations in a fixed window |
| Question | Does this user-visible change have an assert? | Why did this break: product bug, broken test, or environment? |
| Filter | Skip chores (docs, formatting, dependency bumps) | Join each failure to the exact revision and logs |
| Output | Draft coverage plan | Draft fix plus a tracked finding |
| Human step | Approve and merge the new test | Review, merge, deploy, and re-run the failing assert |

"No coverage gap found today" from Loop A says nothing about Loop B's backlog. Research on change-aware test generation, such as [ChaCo](https://software-lab.org/publications/icse2026_ChaCo.pdf) and Uber's [AutoCover](https://homes.cs.washington.edu/~rjust/publ/auto_cover_icse_2026.pdf) (both ICSE 2026), follows the same split: automation proposes tests for new code, people decide what merges.

---

## When is a finding closed?

We once closed a ticket because an agent had opened a draft fix. The draft linked a run URL. Nobody recorded which log pages were unread. The merge landed days later on a different SHA from the one we deployed, and the next nightly failed the same assert. The finding had never been closed; we had filed paperwork.

![Evidence planes feed a finding record; closure needs disposition, asserts, execution, deploy, and re-verification](/assets/images/diagrams/oct/e2e-finding-closed.svg)

Each system may claim only what it owns:

| Plane | May claim | May not claim alone |
|-------|-----------|---------------------|
| CI scheduler | Run, ref, attempt, artifacts, concurrency | That every scenario executed |
| E2E harness | Fixtures, sessions, skipped / blocked / failed / verified | That a product root cause is true |
| Agent runtime | Investigation steps and tool calls | That terminal status equals a usable result |
| Observability | Logs and metrics inside stated bounds | That empty data means healthy ([it is often truncated](/blog/no-data-is-often-truncated-data/)) |
| Pull request | A reviewable proposal with links | That remediation succeeded |
| Human | Ownership, risk, merge, deploy verification | Nothing automatic replaces this |

**Minimum finding record:** window; run URL and attempt; target SHA; session or trace IDs; query links and coverage limits; source and deployed revision; candidate URL and status; confidence and unknowns; regression assertion; review decision; deploy and verification-run evidence. Keep secrets out.

**Closure checklist.** A finding is closed only when:

1. Investigated scope and evidence limits are recorded.
2. The candidate has a human disposition, not just a generated URL.
3. Runnable positive and negative assertions exist where a regression is warranted.
4. Required checks executed rather than silently skipped ([CI flakes](/blog/ai-agent-evals-cicd-flakes/)).
5. The fixed revision is observed on the intended environment.
6. The post-change run passes the specific assertion.
7. The next scheduled review can mark the finding resolved, open or contradicted without repeating the investigation.

Closing a finding by weakening the assert to match a broken product is an open finding with better paperwork. [Applause's 2026 report](https://www.applause.com/state-of-digital-quality-2026/functional-testing-report/) flags the same risk with "self-healing" test automation.

---

## Eight blind spots that keep the loop open

Most open loops fail as bookkeeping, not as model failures. One week our nightly was green while a required suite skipped on a missing credential, a newer pending run replaced an older one, and last week's product fix still was not on the environment the tests hit.

![Eight blind spots from cadence mismatch to missing post-deploy verification](/assets/images/diagrams/oct/e2e-blind-spots.svg)

| Blind spot | What goes wrong | Fix |
|------------|-----------------|-----|
| Cadence mismatch | Feature discovery mistaken for a full failure sweep | Keep Loop A and Loop B explicit |
| Top-N / pagination | Latest N failures or truncated APIs omit the rest | Report limits; mark unread pages incomplete |
| Skip as success | Job success masks skipped suites | Check scenario counts, not only the conclusion |
| Fixture vs product | Missing credentials labelled as product bugs | Fail preflight explicitly |
| Merge ≠ deploy | Merged SHA not live, or telemetry from another env | Observe the exact build on the target |
| Lost proposals | Plans never implemented; drafts cleaned up unread | Retain drafts; adopt fixes deliberately |
| Queue starvation | Newer pending run replaces an older one | Record what actually ran; chase missing windows |
| No post-deploy verify | Fix merged, assert never re-run on the new build | Link a verification run to the finding |

**Measure loop health** by implemented-gap rate, verification latency (merge to re-assert), recurrence of the same failure, duplicate candidates, skip rate, and analysis cost per closed finding. Do not measure PR volume.

## Further reading

- [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) (Anthropic) on regression versus capability questions
- [Testing Pyramid for AI Agents](https://engineering.block.xyz/blog/testing-pyramid-for-ai-agents) (Block) on keeping live LLM work out of default CI
- [AGENTOPS06-BP01: multi-layered testing](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentops06-bp01.html) (AWS Well-Architected) on growing the suite from production

Previous: [AI Agent Evals in CI/CD](/blog/ai-agent-evals-cicd-flakes/). Next: [Why Open Policy Agent for AI agent guardrails](/blog/why-opa-for-ai-agent-guardrails/).
