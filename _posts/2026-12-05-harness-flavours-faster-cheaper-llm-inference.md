---
layout: post
title: "Flavours: Getting 4× More Out of Every LLM Token in a Generic Agent Harness"
date: 2026-12-05 21:30:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 94
mermaid: true
description: "A generic agent harness spends its first dozens of model calls working out where it is. A flavour (a config overlay, a persona, a workspace snapshot and a few guideline skills) gives it that for free. On the same model and the same cloud cost question, the flavoured run finished 6× faster, with 3.3× fewer model calls and 4.2× fewer tokens."
tags: [ai-agents, agent-harness, context-engineering, llm-inference, tokens, finops, go]
permalink: /blog/harness-flavours-faster-cheaper-llm-inference/
faqs:
  - question: "What is a harness flavour?"
    answer: "A folder that specialises a generic agent harness for one kind of work without changing its code: a config overlay applied beneath the user's own config, a persona placed above the project's AGENTS.md, a set of workspace probes whose output is handed to the model before its first call, and a few skills written as guidelines. In Genie you pick one with --flavour, and every trace is tagged with its name."
  - question: "How can a flavour use fewer tokens if it adds text to the prompt?"
    answer: "The persona and snapshot add a few thousand tokens once, at the front of the prompt, where they are cached. In exchange the model skips the discovery calls it would otherwise make (which identity am I, which accounts, which tools are installed), and each skipped call saves its whole re-sent context. In our run that trade turned 52 model calls into 16 and 1.38 M tokens into 0.33 M."
  - question: "Why did the run without a flavour take 37 minutes?"
    answer: "It spent the run exploring: 120 shell calls, 28 tool searches and 15 attempts to read credential folders the harness protects by design. Every one of those steps re-sent a growing context to the model. The answer it reached matched the flavoured run on the headline numbers; it simply took six times as long to get there."
  - question: "Do flavours make the model more accurate?"
    answer: "Not on their own. In our comparison each run got something right that the other missed. Flavours make the model faster and more directed; accuracy comes from the guidance inside them, which we tightened after spot-checking both runs."
  - question: "Why write skills as guidelines rather than step-by-step scripts?"
    answer: "A script fits one account layout and breaks on the next. Guidelines say where the money usually is, which API calls are billed, and which numbers mislead (for example a charge with a matching refund). The model still decides the steps, but it starts from the right place."
---

A generic agent harness is a brilliant new hire with amnesia. Every session it walks into the building, asks who it is, which accounts it can see, what tools are on the machine and what "the bill" means here. A specialised agent skips all of that because someone wrote it down.

This week we shipped **flavours** in Genie, our Go agent harness: a way to give the generic harness that written-down context for one domain without forking it. Today we ran the same cloud cost question with and without one, on the same model, and measured where the inference went.

The headline, for a full multi-cloud cost analysis:

- **6.1× faster**: 360 s with the flavour, 2,202 s without.
- **3.3× fewer model calls**: 16 against 52.
- **4.2× fewer tokens**: 0.33 M against 1.38 M, input and output both down about 4×.
- **8.4× fewer uncached input tokens**, the part you actually pay full price for, because the cache hit rate rose from **76% to 88%**.
- **0 attempts to read protected credential folders**, against 15.

**Key takeaways**

- **Most agent inference is spent on orientation, not on the task.** Every discovery call re-sends the whole growing context; cutting calls cuts tokens faster than trimming prompts does.
- **Hand the model a snapshot instead of letting it explore.** A few cheap, parallel, read-only probes before the first call replace dozens of model round trips.
- **Put stable context at the front of the prompt.** The flavour's persona and snapshot are the same for every call in a session, so they are cached, and the cache hit rate went up, not down.
- **Write skills as guidelines, not scripts.** Say where the money usually is and which numbers lie; let the model pick the steps.
- **Speed is not accuracy.** Both runs made mistakes the other avoided. Spot-check, then turn each mistake into a general rule in the flavour.
{: .key-takeaways}

---

## 1. What a flavour is

A flavour is a folder. Nothing in it is code the harness has to know about:

| Part | What it does | Where it lands |
|---|---|---|
| `genie.toml` | Config overlay: approval level, timeouts, allowed environment variables, snapshot probes | Beneath the user's own config, so the user always wins |
| `persona.md` | Who the agent is and how it works in this domain | Above the project's `AGENTS.md` in the system prompt |
| Snapshot probes | Small read-only commands run before the first model call | A brief in the first message |
| `skills/` | Domain guidelines the model loads when relevant | On demand, by name |

The probes are deliberately boring. Each one is an argv (no shell), runs in parallel with the others, has a time and output cap, sees only `PATH`, `HOME` and the variables the flavour lists, and can be gated with a `when` condition (only run the AWS probe if the AWS CLI is installed). Their output is the *workspace snapshot*: which cloud identities are active, which profiles and regions exist, which cost tools are installed, which billing accounts are open, and the user's own scope file if they wrote one.

```mermaid
flowchart LR
  subgraph Before["Generic harness"]
    A1[Model call: who am I?] --> A2[shell: list profiles]
    A2 --> A3[Model call: which accounts?]
    A3 --> A4[shell: try each profile]
    A4 --> A5[Model call: what tools exist?]
    A5 --> A6[... dozens more round trips]
  end
  subgraph After["With a flavour"]
    B0[Probes run in parallel, no model] --> B1[Model call 1 already knows identities, accounts, tools]
    B1 --> B2[Wide, targeted queries]
  end
```

We built two flavours this week alongside the existing coding, infra, data and research ones: **security** (cloud posture, secrets, IaC and image scanning) and **finops** (cloud spend). The numbers below come from finops.

## 2. The experiment

Same harness build, same model, same prompt, same empty working folder. The only difference was `--flavour finops`.

| | |
|---|---|
| Model | `glm-5.4` on Ollama Cloud, thinking off |
| Mode | `genie run --plan`: the harness only allows calls it rates read-only |
| Clouds | A multi-account AWS organisation, several GCP billing accounts, one Azure tenant |
| Prompt | Explain where the cloud spend goes and what to cut. Round 2 added: do the whole analysis now, not a plan |
| Tracing | Langfuse, plus the harness's own usage export (input, output and cached tokens) |

We ran it twice. Round 1 was the plain question. Round 2 told the agent to finish the job instead of stopping to ask.

All figures in this post are counts, durations and ratios. Account IDs, names and dollar amounts from the real bill are left out on purpose.

## 3. Round 1: the cheapest run is the one that gives up

| | No flavour | Flavour |
|---|---:|---:|
| Wall time | 74 s | 200 s |
| Model calls | 4 | 17 |
| Shell calls | 1 | 25 |
| Input tokens | 13.0 k | 198.7 k |
| Output tokens | 4.4 k | 14.7 k |
| Cache hit rate | 56% | 88% |
| Outcome | Five questions back to the user | Organisation, payer, linked accounts, last month's total, open GCP billing accounts, one data-quality warning |

On paper the run without a flavour was 15× cheaper. In practice it bought nothing. Its one shell call tried to list a credential folder the harness protects, it spent three calls searching for tools, and then it asked the user which accounts, which period and which clouds they meant.

The flavoured run never had to ask: the snapshot had already told it which profiles map to which accounts and roles, and that the GCP CLI was logged in. Its first model call went straight to the payer account's billing data.

This is the trap with measuring agents by tokens alone. **A run that stops early is always cheap.** The useful measure is tokens per answered question.

## 4. Round 2: the same answer, a quarter of the inference

With the instruction to finish, both runs produced an analysis. Both arrived at the same AWS monthly totals. The cost of getting there was very different.

| | No flavour | Flavour | Ratio |
|---|---:|---:|---:|
| Wall time | 2,202 s (36.7 min) | 360 s (6.0 min) | **6.1×** |
| Model calls | 52 | 16 | **3.3×** |
| Shell calls | 120 | 48 | 2.5× |
| Tool searches | 28 | 0 | — |
| Blocked credential reads | 15 | 0 | — |
| Trace observations | 2,053 | 689 | 3.0× |
| Input tokens | 1,260,743 | 303,665 | **4.2×** |
| — of which cached | 963,648 | 268,288 | |
| — uncached | 297,095 | 35,377 | **8.4×** |
| Output tokens | 119,465 | 28,886 | **4.1×** |
| Cache hit rate | 76.4% | 88.4% | |

### Where the tokens went

An agent loop re-sends its whole context on every model call. So the total input bill is roughly *calls × average context*, and the number of calls dominates.

| Per model call | No flavour | Flavour |
|---|---:|---:|
| Input tokens | 24.2 k | 19.0 k |
| Output tokens | 2.3 k | 1.8 k |
| Uncached input | 5.7 k | 2.2 k |
| Wall time per step (model + tools) | 42 s | 22.5 s |

The flavoured run's calls were not dramatically smaller (about 20% less context each). It simply made a third as many. The baseline spent its extra 36 calls on orientation: listing profiles one by one, guessing which ones worked, searching for tools by name, retrying credential paths it was not allowed to read, and re-reading output it had already seen. Each of those steps carried the full context along with it.

The uncached figure is the one we care about most. With prompt caching, the cached prefix costs a fraction of fresh input and is processed much faster. The baseline's context kept changing shape as it explored (new tool results, new tools discovered mid-run), so more of each prompt fell outside the cached prefix. The flavour put its persona and snapshot at the very front, where they stay byte-identical for the whole session. **Adding context to the prompt raised the cache hit rate from 76% to 88%**, because the added context was the stable part.

### Where the time went

Inference speed per token did not change: same model, same provider. The 6× comes from three things:

1. **Fewer serial round trips.** 16 model calls instead of 52. Each call has a fixed cost (queueing, time to first token) before any output streams.
2. **Probes run before the model, in parallel.** The snapshot's identity, profile and billing checks ran concurrently, each capped in time, with no model in the loop. Without it the model discovered the same facts one tool call at a time, each followed by a model call to decide what to do next.
3. **Wider questions.** The finops guidance says Cost Explorer calls are billed, so ask one wide question (account × service over three months), save the result and slice it locally. The baseline asked many narrow questions.

## 5. What it bought, and what it got wrong

Speed means nothing if the answer is worse, so we spot-checked both reports against the bill.

**What the flavour found that the baseline did not:** it attributed the largest month-over-month increase to specific usage types (intra-region data transfer and a set of large ARM instances) rather than to a service name, listed the resources behind them, estimated GCP spend from an inventory when no billing export existed, reported Azure's status, and ended with an explicit "not checked" list.

**What the baseline found that the flavour did not:** the existing cost-and-usage exports, cost-allocation tags that were defined but never activated, and the spend on security tooling.

**Mistakes the flavour made:**

- It excluded a large line item as an anomaly. That line was a charge with a matching refund; the baseline handled it correctly.
- It reported 8 unattached disk volumes. There were 61. It listed the first page of results instead of counting.

Neither mistake was about the domain knowledge the model lacked; both were about *how* to read the data. So the fix went into the flavour as general guidance, not as a rule for this account:

- "A line that does not reconcile is usually a charge with a matching refund or credit: group it by record type before excluding anything."
- "Count and sum before listing: use server-side filters and aggregate queries per account and region, then show only the largest examples. Don't cap results when counting."

That is the loop we want: run, spot-check, turn each mistake into a general rule, and keep the rule in the flavour so every later run benefits.

## 6. Guidelines, not scripts

The first draft of our skills read like runbooks: run this command, then this one, then filter like so. They worked on the account we tested and would have broken on the next one, with a different organisation layout, a missing billing export or a disabled API.

We rewrote every skill as guidelines. Here is roughly what the AWS cost skill says now:

- Start at the payer account; one profile there sees every linked account.
- Each Cost Explorer request is billed: ask few, wide questions and slice the result locally.
- Rank changes by absolute amount, not percentage.
- "EC2 - Other" bundles disks, snapshots, NAT, data transfer and public IPs: always split it.
- If a feature (Cost Optimization Hub, Compute Optimizer) is not enabled, that is a finding.

None of it names a command sequence. The model still plans its own steps; the guidelines make sure it starts where the money is and does not trip on numbers that are known to mislead. That is the same split a senior engineer gives a new hire: here is where to look and what to watch out for, now go.

## 7. Safety comes with the speed

A finops or security agent runs cloud CLIs against real accounts. Letting it run freely is what makes it fast, so the harness has to know which calls are safe.

The flavours ship with a classifier for cloud CLIs (`aws`, `gcloud`, `gsutil`, `az`, `bq`, `infracost` and common scanners) that rates each command:

| Command shape | Rating | Effect |
|---|---|---|
| `describe-*`, `list-*`, `get-*`, cost queries, `SELECT` | Read | Runs freely, even in read-only plan mode |
| Create, update, tag, attach | High | Needs approval |
| `delete-*`, `terminate-*`, `purge-*`, `DROP`, `TRUNCATE` | Critical | Approval every single time |
| Reading a secret value (Secrets Manager, Key Vault, Secret Manager) | Critical | Approval every single time |

This is what let both runs work in `--plan` mode at all: the read-only cost queries were rated as reads and allowed through, while anything that could change or reveal something stopped for a human. The flavour also lists only the environment variables it needs; raw access keys are not on that list.

## 8. Caveats

- **One run per arm.** These are single measurements on one real environment, not a benchmark suite. The direction is large enough (3–8× on every axis) that we are confident in it; the exact ratios will move.
- **Provider stalls.** Two earlier flavoured attempts died when the provider stopped streaming for more than three minutes. We reran with a longer first-token timeout. That is a provider problem, not a flavour problem, but it is part of the real cost of running agents today.
- **Plan mode.** Both runs were read-only. A run that is allowed to act would show different numbers.
- **Flavours do not help on generic coding benchmarks.** On our fair multi-harness run (terminal-bench sample, 6 tasks × 3 attempts, same `glm-5.3-flash` model for every harness), Genie's simple mode solved 14 of 18 against 15 for Goose and Pi, but used the most input tokens: 15.2 M against 11.2 M and 9.2 M. Those tasks are short and self-contained; there is little orientation to save. Flavours pay off where the expensive part of the job is learning the environment.

## 9. Why this matters beyond finops

The pattern is not specific to cost analysis. Every domain has a short list of facts an expert checks first and a short list of traps they know to avoid. A generic agent rediscovers the first list with expensive round trips and falls into the second.

A flavour moves both lists out of inference and into configuration:

- **Facts** become probes: cheap, parallel, bounded, run before the model starts.
- **Traps** become guidelines: a few sentences the model reads only when the task needs them.
- **Risk** becomes ratings the harness enforces, so speed does not cost safety.

The model does the part only a model can do: decide what to look at next, and explain what it found. Everything else is cheaper done once, ahead of time.

```bash
genie run --flavour finops --plan "Where does our cloud spend go, and what should we cut?"
```
