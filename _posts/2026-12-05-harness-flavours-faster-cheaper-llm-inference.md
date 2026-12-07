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

There is a [one-minute scene in *Singam*](https://www.youtube.com/shorts/y7KO5HzpJnY) that explains this whole post better than any chart in it.

Some context if you haven't seen it: [*Singam*](https://en.wikipedia.org/wiki/Singam_(film)) ("lion" in Tamil) is a 2010 police action film from [Tamil cinema](https://en.wikipedia.org/wiki/Tamil_cinema), the film industry of the south Indian state of [Tamil Nadu](https://en.wikipedia.org/wiki/Tamil_Nadu). [Suriya](https://en.wikipedia.org/wiki/Suriya) plays Duraisingam, a sharp, no-nonsense police inspector in Nallur, a small village in [Thoothukudi](https://en.wikipedia.org/wiki/Thoothukudi) district. The comedian [Vivek](https://en.wikipedia.org/wiki/Vivek_(actor)) plays Erimalai, his well-meaning but bumbling head constable. Duraisingam's father runs a wholesale grocery business in the village, which is where this scene comes in. (The clip has Tamil dialogue; the gist below is all you need.)

A lorry (truck) of groceries is due at the family shop, and Erimalai is asked to ring the market and check on it. He calls and asks if the load has arrived. Yes. He hangs up. He calls back: what time? He hangs up. He calls back again: how many sacks? Every call gets him one fact and costs him a full round of dialling, greetings and waiting.

Duraisingam (Suriya) watches this for a while, takes the phone, says *"Avlothaane?"* (Tamil for "Is that all?", said in the tone of "you're making a meal of this"), and makes one call. He comes back with the arrival time, the sack count, every item on the lorry down to the palm [jaggery](https://en.wikipedia.org/wiki/Jaggery) (an unrefined sugar sold in blocks), which lorry service brought it, and the shopkeeper's message for his father.

Same phone, same shopkeeper, same market. One of them knew what he needed before he dialled.

A generic agent harness is Erimalai. Every session it rings the model to ask who it is. Then it rings again to ask which accounts it can see. Then again for which tools are on the machine, and again for what "the bill" means here. Each call re-sends everything said so far, so the phone bill grows with every question. A specialised agent is Duraisingam: it walks in already knowing the shop, and asks for everything at once.

This week we shipped **flavours** in Genie, our Go agent harness: a way to hand the generic harness Duraisingam's notebook for one domain without forking it. Today we ran the same cloud cost question with and without one, on the same model, and measured where the inference went.

The headline, for a full multi-cloud cost analysis (Erimalai vs Duraisingam, scored):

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

## 1. What a flavour is: Duraisingam's notebook

Duraisingam doesn't have a better phone. He knows the shop: what usually comes on the lorry, who to ask, what his father will want to hear. A flavour is that knowledge, written down once.

It is a folder. Nothing in it is code the harness has to know about:

| Part | What it does | Where it lands |
|---|---|---|
| `genie.toml` | Config overlay: approval level, timeouts, allowed environment variables, snapshot probes | Beneath the user's own config, so the user always wins |
| `persona.md` | Who the agent is and how it works in this domain | Above the project's `AGENTS.md` in the system prompt |
| Snapshot probes | Small read-only commands run before the first model call | A brief in the first message |
| `skills/` | Domain guidelines the model loads when relevant | On demand, by name |

The probes are the bit that does the most work, and they are deliberately boring. Each one is an argv (no shell), runs in parallel with the others, has a time and output cap, sees only `PATH`, `HOME` and the variables the flavour lists, and can be gated with a `when` condition (only run the AWS probe if the AWS CLI is installed). Their output is the *workspace snapshot*: which cloud identities are active, which profiles and regions exist, which cost tools are installed, which billing accounts are open, and the user's own scope file if they wrote one. It is the answer to every "what time? how many sacks?" call, collected before the model picks up the phone.

```mermaid
flowchart LR
  subgraph Before["Generic harness: the Erimalai method"]
    A1[Model call: who am I?] --> A2[shell: list profiles]
    A2 --> A3[Model call: which accounts?]
    A3 --> A4[shell: try each profile]
    A4 --> A5[Model call: what tools exist?]
    A5 --> A6[... dozens more round trips]
  end
  subgraph After["With a flavour: Avlothaane? (is that all?)"]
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

## 3. Round 1: the cheapest call is the one that hangs up early

| | No flavour | Flavour |
|---|---:|---:|
| Wall time | 74 s | 200 s |
| Model calls | 4 | 17 |
| Shell calls | 1 | 25 |
| Input tokens | 13.0 k | 198.7 k |
| Output tokens | 4.4 k | 14.7 k |
| Cache hit rate | 56% | 88% |
| Outcome | Five questions back to the user | Organisation, payer, linked accounts, last month's total, open GCP billing accounts, one data-quality warning |

![Round 1 input tokens: without the flavour 13k, and the run asked five questions back; with the flavour 199k, and the run answered.](/assets/images/diagrams/go-agents/flavour-round1-cheap-vs-useful.svg)

On paper the run without a flavour was 15× cheaper. In practice it bought nothing. This is Erimalai's first call: "Has the load arrived?" Cheap, quick, and it leaves you knowing almost nothing. Its one shell call tried to list a credential folder the harness protects, it spent three calls searching for tools, and then it rang the user back with five questions: which accounts, which period, which clouds they meant.

The flavoured run never had to ask: the snapshot had already told it which profiles map to which accounts and roles, and that the GCP CLI was logged in. Its first model call went straight to the payer account's billing data.

This is the trap with measuring agents by tokens alone. **A run that stops early is always cheap.** Nobody ever ran up a phone bill by hanging up after one question. The useful measure is tokens per answered question.

## 4. Round 2: same lorry, same sacks, a quarter of the calls

With the instruction to finish, both runs produced an analysis. Erimalai did eventually find out how many sacks were on the lorry. Both arrived at the same AWS monthly totals. The cost of getting there was very different.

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

![How much less the flavoured run used in round 2: uncached input 8.4×, wall time 6.1×, input tokens 4.2×, output tokens 4.1×, model calls 3.3×, shell calls 2.5×.](/assets/images/diagrams/go-agents/flavour-round2-reduction.svg)

### Where the tokens went

An agent loop re-sends its whole context on every model call. So the total input bill is roughly *calls × average context*, and the number of calls dominates.

| Per model call | No flavour | Flavour |
|---|---:|---:|
| Input tokens | 24.2 k | 19.0 k |
| Output tokens | 2.3 k | 1.8 k |
| Uncached input | 5.7 k | 2.2 k |
| Wall time per step (model + tools) | 42 s | 22.5 s |

The flavoured run's calls were not dramatically smaller (about 20% less context each). It simply made a third as many. The baseline spent its extra 36 calls redialling the shop: listing profiles one by one, guessing which ones worked, searching for tools by name, retrying credential paths it was not allowed to read, and re-reading output it had already seen. Each of those steps carried the full context along with it. Imagine if every time Erimalai called back he had to recite the whole previous conversation before asking his next question. That is literally how an agent loop works.

The uncached figure is the one we care about most. With prompt caching, the cached prefix costs a fraction of fresh input and is processed much faster. The baseline's context kept changing shape as it explored (new tool results, new tools discovered mid-run), so more of each prompt fell outside the cached prefix. The flavour put its persona and snapshot at the very front, where they stay byte-identical for the whole session. **Adding context to the prompt raised the cache hit rate from 76% to 88%**, because the added context was the stable part.

![Round 2 input tokens split by cache hits: without the flavour 964k cached and 297k uncached; with the flavour 268k cached and 35k uncached.](/assets/images/diagrams/go-agents/flavour-round2-input-split.svg)

### Where the time went

Inference speed per token did not change: same model, same provider. The 6× comes from three things:

1. **Fewer serial round trips.** 16 model calls instead of 52. Each call has a fixed cost (queueing, time to first token) before any output streams: the dialling, the ringing, the "hello, who's this?".
2. **Probes run before the model, in parallel.** The snapshot's identity, profile and billing checks ran concurrently, each capped in time, with no model in the loop. Without it the model discovered the same facts one tool call at a time, each followed by a model call to decide what to do next.
3. **Wider questions.** The finops guidance says Cost Explorer calls are billed, so ask one wide question (account × service over three months), save the result and slice it locally. That is the *Avlothaane?* ("is that all?") call: time, count, items and lorry service in one go. The baseline asked many narrow questions.

## 5. What it bought, and what it got wrong

Here the film is kinder to its hero than real life is to ours. Speed means nothing if the answer is worse, so we spot-checked both reports against the bill.

**What the flavour found that the baseline did not:** it attributed the largest month-over-month increase to specific usage types (intra-region data transfer and a set of large ARM instances) rather than to a service name, listed the resources behind them, estimated GCP spend from an inventory when no billing export existed, reported Azure's status, and ended with an explicit "not checked" list.

**What the baseline found that the flavour did not:** the existing cost-and-usage exports, cost-allocation tags that were defined but never activated, and the spend on security tooling.

**Mistakes the flavour made:**

- It excluded a large line item as an anomaly. That line was a charge with a matching refund; the baseline handled it correctly.
- It reported 8 unattached disk volumes. There were 61. It listed the first page of results instead of counting. Imagine Duraisingam confidently announcing 8 sacks when the lorry carried 48.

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

None of it names a command sequence. The model still plans its own steps; the guidelines make sure it starts where the money is and does not trip on numbers that are known to mislead. That is the same split a senior engineer gives a new hire: here is where to look and what to watch out for, now go. Nobody gave Duraisingam a script for the call. He just knew what a lorry delivery involves, so he knew what to ask.

## 7. Safety comes with the speed

Remember that Duraisingam is a police inspector, not a shopkeeper, which is the other half of this. Asking questions freely is fine; touching things needs authority.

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
- **Flavours do not help on generic coding benchmarks.** On our [multi-harness Terminal-Bench comparison](/blog/fair-agent-harness-benchmark-terminal-bench/) (6 tasks × 3 attempts, same `glm-5.3-flash` model for every harness), Genie's latest build solved 18 of 18 against 15 for Goose and Pi, and used 667k input tokens per solve against Pi's 615k and Goose's 747k. Its gains there came from how it sends tool results, not from flavours. Those tasks are short and self-contained; there is little orientation to save. If there's only one question to ask, Erimalai and Duraisingam make the same call. Flavours pay off where the expensive part of the job is learning the environment.

## 9. A third flavour: SRE on Grafana, with waits that survive a restart

Finops answers one question and stops. SRE work often ends in "tell me when it recovers", which is a different problem: the agent has to wait, possibly for an hour, without burning model calls and without losing the thread if the harness restarts. So the next flavour, **sre**, pairs the same notebook idea with Genie's durable monitors, which are now on by default.

It is the same kind of folder:

| Part | What it holds |
|---|---|
| `genie.toml` | The official Grafana MCP server, limited to its 25 read-only tools (metrics, logs, traces, alerts, dashboards); reads run without prompts, changes still ask |
| `persona.md` | How an on-call engineer works: check alerts and recent deploys first, state the query behind every number, link to the dashboard |
| `skills/grafana-triage` | The order to look in, and which query answers which question |
| `skills/watch-a-signal` | How to turn "tell me when X" into a monitor: which query to sample, what value to track, when to fire |
| `sre.md` | Your services, SLOs and data sources, read before the first tool call |

A monitor re-runs one read-only probe on a schedule (a PromQL or LogQL query through the Grafana tools, a CLI command, a file or a process) and wakes the agent when a condition holds. The watch is stored, not held in memory, so it outlives the process that started it.

We pointed it at a real Grafana stack, with `glm-5.3-flash` as the model and every trace in Langfuse. Single runs on one environment, so read them as what it does, not a benchmark:

| Request | What happened |
|---|---|
| "How healthy is the cluster?" | **17 s, 8 Grafana calls.** It reported the firing alerts, three scrape targets down and a crash-looping operator, each with its query and a link |
| "Watch the log store's pod and tell me when it's back" | It started a monitor on a Prometheus query and waited. We **killed Genie with `kill -9`** mid-wait and restarted it. The monitor kept sampling, fired when the pod came back up, and the original request finished: final state, measured downtime, and a note that the target was still flapping |
| "Why does it keep flapping?" | **About 70 s.** It found two `up` series for the same pod, one per node: a stale duplicate scrape target, not a restarting pod |

Testing found real gaps, and each became a fix in Genie rather than a workaround in the flavour:

- **MCP tools could not drive a monitor**, so there was no durable way to watch a query. Read-only tools from configured MCP servers can now be monitor probes.
- **The resumed turn did not know what the user had asked.** After the restart it ran more than 30 queries over about 3 minutes and started new monitors. The wake-up now carries the original request, and the same test finished in 75 s with 5 queries and no new monitors.
- **Query results arrived as JSON text**, and the model's watch expressions kept failing on it. Results are now decoded before the expression runs.

The flavour is an example folder in Genie's repository. Copied to `~/.genie/flavours/sre`, with `GRAFANA_URL` and a Viewer service-account token set, it runs as:

```bash
genie --flavour sre grant
```

## 10. Why this matters beyond finops

The scene gets shared in corporate training decks for a reason, and it isn't about lorries. The pattern is not specific to cost analysis. Every domain has a short list of facts an expert checks first and a short list of traps they know to avoid. A generic agent rediscovers the first list one phone call at a time and falls into the second.

A flavour moves both lists out of inference and into configuration:

- **Facts** become probes: cheap, parallel, bounded, run before the model starts.
- **Traps** become guidelines: a few sentences the model reads only when the task needs them.
- **Risk** becomes ratings the harness enforces, so speed does not cost safety.

The model does the part only a model can do: decide what to look at next, and explain what it found. Everything else is cheaper done once, ahead of time.

Give your agent the notebook, and let it make the one call.

*Avlothaane.* That's all.

```bash
genie run --flavour finops --plan "Where does our cloud spend go, and what should we cut?"
```
