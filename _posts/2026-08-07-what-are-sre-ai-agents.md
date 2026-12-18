---
layout: post
title: "What Is an AI SRE? Uses, Limits and How to Evaluate One"
seo_title: "AI SRE Agents: What They Do, Limits and How to Evaluate"
date: 2026-08-07 14:00:00 -0700
last_modified_at: 2026-12-04 10:00:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 35
description: "What an AI SRE is, what it can and cannot do on call, how it should show confidence and verify a fix, and 10 questions to ask before you buy one."
image: /assets/images/og-default.png
tags: [ai-agents, sre, incident-response, on-call, production, aiden]
permalink: /blog/what-are-sre-ai-agents/
faqs:
  - question: "What are SRE AI agents?"
    answer: "Agents that help site reliability and on-call teams triage incidents, query observability and change planes, and draft evidence-backed next steps — with budgets and human review, not open-ended auto-remediation theater."
  - question: "How is an SRE AI agent different from a chatbot?"
    answer: "A chatbot answers questions in a thread. An SRE agent runs a bounded tool loop against live systems, leaves an auditable trail, and stops when evidence or policy says stop."
  - question: "Should SRE agents remediate automatically?"
    answer: "Not as the first milestone. Start with parallel context gathering and human-reviewable outputs. Remediations need fail-closed gates, receipts, and Judgment-style health checks — not demo confidence."
  - question: "Can an AI SRE explain how confident it is in a root cause?"
    answer: "Only when confidence is tied to evidence: which causes were ruled out and by which query, which checks did not run, and what result would disprove the leading theory. A model's self-reported percentage is not calibrated and should not be trusted on its own."
  - question: "How do SRE agents verify that a fix worked?"
    answer: "By checking the system, not their own report. Re-run the expression that fired the alert over a window after the change, confirm the symptom metric is back to baseline, and check that no new errors appeared."
  - question: "How do you evaluate an AI SRE platform?"
    answer: "Replay five to ten past incidents where you already know the cause, run each more than once, and check whether every claim links to a query you can re-run. Ask what it does when a tool returns no data, what it can change without approval, and what one investigation costs."
---

An **AI SRE** (also called an SRE AI agent) is an agent that helps on-call engineers investigate incidents. It has read access to your observability and change systems: it pulls metrics, logs and recent deploys, ranks possible causes, rules some out, and drafts a root cause analysis for a human to approve. Unlike a chatbot, it runs tools against live systems and leaves a record of what it checked. Automatic remediation is a separate, higher-risk capability; triage is useful without it.

This page covers what an AI SRE is good for, where it fails, how it should express confidence and verify fixes, and how to evaluate one. It is based on building and running one in production.

Fast path: [SRE on-call starter pack](/start/sre-on-call/). A topic map is [AI agents for SRE](/topics/ai-agents-sre/). For triage, see [AI incident triage](/topics/ai-incident-triage/). A longer discussion of on-call use is on StackGen: [AI Incident Triage for SREs](https://stackgen.com/blog/ai-incident-triage-for-sres-what-works-on-call).

---

## What good looks like (and what does not)

**Helps on-call**

- Parallel context gathering with a budget (time, tools, tokens)
- Evidence from systems of record — metrics, logs, deploys — with source and time range
- Outputs a human can skim in under a minute: what was checked, what was not, what to do next
- Hard stops when required digs are missing ([curiosity before confidence](/blog/curiosity-before-confidence/))

**Sounds good in a demo**

- A confident causal narrative without enough evidence
- “Root cause: the deploy” before identity and onset are established ([hypothesis ladder](/blog/hypothesis-ladder/))
- Unbounded remediation without approval or rollback controls
- Green HTTP while judgment quietly drifts ([SRE for agentic systems](/blog/sre-for-agentic-systems/))

A fluent explanation is not evidence that the proposed cause is correct.

---

## What problems does an AI SRE address?

- **The first minutes of an incident.** Most of the early time goes to opening dashboards, searching logs and asking what deployed. An agent can run those reads in parallel while the on-call engineer joins the call.
- **Investigations that depend on who is on call.** A fixed investigation workflow runs the same checks every time, so a junior engineer at 3 a.m. starts from the same evidence as the service owner ([evidence-gated RCA](/blog/evidence-gated-multiplane-rca/)).
- **The same alert, investigated from scratch.** Past findings can seed the next run ([stop re-investigating the same alert](/blog/stop-re-investigating-the-same-alert/)).
- **Write-up toil.** A timeline and draft RCA built from the queries that actually ran.

It does not fix missing telemetry, unclear ownership or noisy alerts. An agent inherits those problems, and often makes them more visible.

---

## Can an AI SRE explain how confident it is in a root cause?

Only if confidence comes from evidence. A model that writes "90% confident" has not measured anything. Useful confidence looks like this:

- which causes were ruled out, and by which query ([hypothesis ladder](/blog/hypothesis-ladder/))
- which required checks did not run, or returned no data
- what result would disprove the leading theory
- a clear label when the conclusion is still a hypothesis ([ungrounded synthesis must read as hypothesis](/blog/ungrounded-synthesis-as-hypothesis/))

When required checks are missing, the right output is "unresolved, here is what to check next", not a guess ([curiosity before confidence](/blog/curiosity-before-confidence/)).

---

## How does an SRE agent verify that a fix worked?

By checking the system, not its own report:

1. Re-run the expression that fired the alert over a window after the change ([measure the firing expression first](/blog/measure-the-firing-expression-first/)).
2. Confirm the symptom metric is back to its baseline, not just below the threshold.
3. Check that no new error signals appeared on the same service or its dependencies.

An agent that says "fixed" because its last command exited 0 has verified nothing ([evidence-based verification](/blog/evidence-based-verification/), [is the task actually done?](/blog/is-the-task-actually-done/)).

---

## Triage vs RCA vs remediation

| Mode | Job of the agent | Human role |
| ------ | ------------------ | ------------ |
| **Triage** | Shrink blast radius; decide what to check next | Owns priority and customer impact |
| **RCA** | Eliminate causes with evidence; narrate last | Approves the write-up |
| **Remediation** | Propose or execute a bounded change | Approves mutations; needs receipts |

Triage can remain read-only. Remediation requires separate authorization, rollback planning, and evidence that a proposed action is appropriate; see [demo-to-deploy failure modes](/blog/demo-to-deploy-receipts/).

---

## How to evaluate an AI SRE platform

Demos run on clean alerts. Evaluate on your own history: replay five to ten past incidents where you already know the cause, and run each more than once. One good run says little; [pass^k](/blog/from-vibes-to-contracts-agent-evals/) (passing on every one of k tries) says more. Then ask:

| # | Question | Why it matters |
|---|----------|----------------|
| 1 | Can I see every query it ran, with source and time range? | Claims you cannot re-run are opinions |
| 2 | What does it do when a tool returns no data or errors? | "No data" is often [truncated data](/blog/no-data-is-often-truncated-data/), and guessing fills the gap with fiction |
| 3 | Does it rule out alternatives before naming a cause? | Early closure is the most common failure ([how we evaluate RCA](/blog/how-to-evaluate-ai-agent-root-cause-analysis/)) |
| 4 | Can I steer or stop it mid-run? | Incidents change while the agent works ([mid-run steering](/blog/steer-ai-agents-mid-run/)) |
| 5 | What can it change without approval, and where is that enforced? | Policy belongs outside the model ([OPA guardrails](/blog/authorize-ai-agent-tool-calls-opa/)) |
| 6 | Is it compared on the same incident across models? | Random reruns mix model skill with incident difficulty ([same-incident bake-off](/blog/same-problem-sre-model-bake-off/)) |
| 7 | What does one investigation cost in wall time and tokens? | Cost per run decides whether it runs on every alert ([benchmarks](/blog/ai-sre-agent-benchmarks-wall-time-tools-tokens/)) |
| 8 | Which models can it use, including yours? | Model choice changes quality and data residency |
| 9 | Where does incident data go, and what is redacted? | Logs carry secrets and personal data ([PII redaction](/blog/pii-redaction-ai-agents/)) |
| 10 | How does it learn from past incidents, and who approves that? | Unreviewed memory drifts ([diary learning loop](/blog/diary-learning-loop/)) |

**Is "AI SRE" a product category or an observability feature?** Both exist. Observability vendors add chat over their own data. Standalone AI SRE agents investigate across several tools (metrics, logs, deploys, tickets) and write up findings. If your evidence lives in more than one system, test whether the agent can reach all of it.

---

## Where the runtime fits

![Platform policy surrounds a bounded runtime loop that manages model choices, tools, context, stop conditions, and trace](/assets/images/diagrams/aug-runtime/agent-runtime-boundary.svg)

*An SRE agent needs a bounded execution loop, not just a fluent model answer.*

An SRE agent still needs an [AI agent runtime](/topics/ai-agent-runtime/) — the loop that plans, calls tools, and stops. Enterprise packaging (tenancy, policy, many teams) is the [platform layer](/blog/aiden-platform/). Keeping those layers separate helps locate budget enforcement and mid-run steering.

---

## Where to go next

- Hub: [AI agents for SRE](/topics/ai-agents-sre/)
- Hub: [AI incident triage](/topics/ai-incident-triage/)
- Definition: [What Is an AI Agent Runtime?](/blog/what-is-an-ai-agent-runtime/)
- Essay: [What actually helps on-call](https://stackgen.com/blog/ai-incident-triage-for-sres-what-works-on-call)
- Discipline: [Hypothesis ladder](/blog/hypothesis-ladder/) · [Evidence-gated RCA](/blog/evidence-gated-multiplane-rca/)

---

**Acknowledgments.** On-call lessons here draw on the StackGen [Aiden](/about/) SRE work; deeper posts credit named teammates where git history supports it.

*Building AI for incident triage without the demo theater? Find me on [GitHub](https://github.com/sks) or [LinkedIn](https://linkedin.com/in/sabithks).*

---

> StackGen develops AI tools for SRE, including incident triage and diagnostic workflows. Product details are at [ai.stackgen.com](https://ai.stackgen.com).
