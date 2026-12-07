---
layout: post
title: "Genie Solved 18 of 18 on Terminal-Bench: A Fair, Pre-Registered Comparison With Goose, Pi and Two Outside Baselines"
date: 2026-12-06 09:00:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 95
description: "We benchmarked our Go agent harness, Genie, against Goose and Pi on Terminal-Bench with the same model. Our first scoreboard was mostly noise, so we pre-registered a fair protocol, fixed what the traces showed, and measured again: solve rate, tokens per solve, per-call context growth, CPU and memory. Genie's latest build solved 18 of 18 against 15 for Goose and Pi, 13 for mini-swe-agent and 12 for Terminus-2, with the fastest median time and the smallest memory footprint. Here is the protocol, the traces, what we changed, and how to read the result."
image: /assets/images/diagrams/agent-benchmarks/results-solve-rate-intervals.svg
tags: [ai-agents, agent-harness, benchmarks, evaluation, terminal-bench, go]
permalink: /blog/fair-agent-harness-benchmark-terminal-bench/
faqs:
  - question: "How do you compare AI agent harnesses fairly?"
    answer: "Hold everything except the harness constant: the same model and endpoint, the same tasks, the same time budgets, the same machine load, and the same judge. Run several attempts per task, report confidence intervals, separate infrastructure errors from agent failures, and write the scoring rules down before you look at results. Give every harness its default configuration and no harness-specific hints."
  - question: "Why do single-attempt agent benchmarks mislead?"
    answer: "Agent runs are noisy. With 10 tasks and one attempt each, a 50% solve rate has a 95% Wilson interval of roughly 24% to 76%, which overlaps almost every other harness in our run. Even at 18 attempts, 18 of 18 and 15 of 18 have overlapping intervals."
  - question: "What is an infrastructure error in an agent benchmark?"
    answer: "A trial that never got a fair grade: the container setup timed out, a package install failed, or the task's test files were missing. Scoring these as 0 punishes the harness for the test rig's problems. We report them separately and never count them as agent losses."
  - question: "Why did our agent use more tokens than other harnesses with the same model?"
    answer: "Its tool results went to the model as JSON objects, with escaped newlines, repeated field names and empty fields, and every byte was resent on every later model call. Goose and Pi send plain text. Genie now renders every tool result as plain text by its shape."
  - question: "Is it cheating to tune an agent's prompts for a benchmark?"
    answer: "If the change only helps because it knows what the benchmark checks, yes. We removed a Genie-only instruction prefix and call caps. Later we added two general prompt sentences written while reading failures on the same tasks, so we no longer count results on those tasks as evidence of improvement. Only a held-out task set can show that."
---


We build [Genie](https://github.com/stackgenhq/homebrew-stackgen), an AI agent harness written in Go. It isn't open source yet, but anyone can install it with `brew install stackgenhq/homebrew-stackgen/genie`. A harness is everything around the model: the loop that calls it, the tools it can use, how it handles long-running commands, when it stops. Two harnesses running the *same* model can get very different results, so we wanted to know where ours stands.

We ran Genie against two well-known open-source harnesses, Goose and Pi, on a sample of [Terminal-Bench](https://www.tbench.ai/) tasks. Every harness used the same model. Genie came first.

A first place on one attempt per task proves little, so we audited the run before believing it. The scoreboard turned out to be mostly noise and test-rig failures. We wrote down a fair protocol, fixed what the traces showed, removed every benchmark-specific hint, and measured again with three attempts per task. Genie came first again: **18 of 18 solved, the fastest median time, and about half the memory of Goose or Pi**. This post is how we benchmark now, what we measure, the numbers, and how to read them.

**Disclosure:** I work on Genie. Everything below was run by the team that builds one of the three harnesses, which is exactly why the protocol, the raw numbers and the mistakes are all in this post.

**Key takeaways**

- **Genie's latest build solved 18 of 18, against 15 for Goose and Pi.** Two outside baselines, mini-swe-agent and Terminus-2, solved 13 and 12. Genie also had the shortest median agent time (200 s against 318–603 s), the lowest peak memory (420 MiB against 700–1,832) and the lowest CPU per trial.
- **It solved them with no benchmark-specific help.** No instruction prefix, no call caps, each task's instruction passed through unchanged, the same as for every other harness.
- **Read it with three caveats.** At 18 attempts the 95% intervals still overlap, Genie's run was on a quieter machine than the others', and we had read Genie's failures on these tasks while fixing it. All three are spelled out under [Results](#results).
- **Our first scoreboard was mostly noise and test-rig failures.** With 10 tasks and one attempt each, every harness's interval overlapped, and 9 of 30 trials never got a fair grade. A pre-registered protocol (three attempts, equal budgets, unchanged instructions, frozen scoring) cut infrastructure errors to 1 of 54.
- **Efficiency is close at the top.** Input tokens per solve: Pi 615k, Genie 667k, Goose 747k, with nearly the same uncached part (44–45k) for all three. Comparing what each harness sends the model, call by call, found Genie's biggest waste: tool results sent as escaped JSON, now fixed.
- **The fixes came from other harnesses.** Plain-text results (Goose, Pi), background shell sessions (Claude Code), stuck-loop detection, a forgiving file-edit tool (Aider) and an image tool all fixed real failures.
- **We caught ourselves tuning for the benchmark, twice.** First a Genie-only instruction prefix and call caps, which we removed. Then two general prompt sentences written while reading these tasks' failures, which we kept, and which is why the next benchmark adds a held-out task set.
{: .key-takeaways}

## The setup

Everything that could be held constant was held constant. The only thing that differs between rows is the harness.

| | |
|---|---|
| **Tasks** | `terminal-bench-sample@2.0`, first 10 tasks in the registry's order. They are real terminal work: build a Cython extension, find the best chess move from a board image, boot a VM, configure a git web server, write a C/Python polyglot file, fix a security bug |
| **Agent model** | `glm-5.3-flash` through the same Ollama Cloud endpoint, for every harness |
| **Judge model** | `deepseek-v4.1-flash`, for every harness. Most tasks are graded by the task's own test script; the judge only covers rubric checks |
| **Runner** | [Harbor](https://github.com/laude-institute/harbor) 0.24.0. Each trial runs in a fresh Docker container, and the task's tests decide pass or fail |
| **Machine** | one Apple M3 Pro laptop; Docker in a VM with 8 CPUs and 20 GiB RAM |
| **Harnesses** | Genie, Goose 1.61.1, Pi 1.8.0, each in its **default** configuration. Later, two outside baselines in their default configurations: mini-swe-agent 2.4.6 and Terminus-2 2.0.0 (see [Results](#results)) |
| **Budgets** | the task's own time limits × 2.0 for the agent (so 900 s becomes 1,800 s) and × 1.667 for setup, the same for every harness |
| **Tracing** | every trial keeps its full local record (trajectory, session log, token counts). Genie and Pi also export traces to Langfuse |
| **Resources** | `docker stats` for every trial container every 5 seconds: CPU, memory, processes |

When these runs started, Genie had three modes (default, plan and auto) selected by a flag. It now runs every request on one loop that decides per request whether to plan, so this post reports one Genie. The earlier modes come up only where they explain a bias or a bug.

## Run 2: the scoreboard that looked like a win

Our second full run (10 tasks, one attempt each) gave a tidy ranking: Genie 50%, Goose 30%, Pi 0%.

![Run 2 task solve rate with 95% Wilson intervals: Genie 50% (5/10), Goose 30%, Pi 0%. All intervals overlap heavily.](/assets/images/diagrams/agent-benchmarks/run2-solve-rate-intervals.svg)

The dots tell the story we wanted. The bars tell the true one. Each bar is a 95% [Wilson confidence interval](https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval#Wilson_score_interval), the range the real solve rate probably sits in given only 10 tries. Genie's 50% could plausibly be anything from 24% to 76%, and Goose's 30% anything from 11% to 60%. With intervals that wide, "Genie beats Goose" is not a claim the data supports.

The second problem was what the zeros meant.

![Run 2 trial outcomes per harness. Pi: 5 of 10 trials were infrastructure errors. Goose: 4. Genie: 0.](/assets/images/diagrams/agent-benchmarks/run2-outcomes.svg)

Pi didn't "score 0%". In 5 of its 10 trials the agent never got a fair start: three times the agent's setup timed out while installing, and twice an `apt-get` exited with code 100 before Pi was even installed. Goose lost 4 trials the same way, some because the task's `tests/` folder was missing from a corrupted cache. Run 2 scored all of these as 0, the same as an agent that tried and got it wrong.

## Seven biases, several of them in our favour

We went through run 2 line by line and wrote down everything that could tilt the result. Each bias got a specific control.

| # | Bias in run 2 | Who it favoured | Control in the fair run |
|---|---|---|---|
| 1 | One attempt per task; intervals overlap for every harness | Whoever got lucky | 3 attempts per task; every number reported with its 95% interval |
| 2 | Infrastructure errors scored as 0 | Harnesses with fast, simple setup (Genie's setup is one static binary) | Infra errors reported separately, never counted as agent losses |
| 3 | Harnesses ran in batches with 8 containers sharing 8 CPUs, so some ran under heavier load than others | Whichever batch ran on a quieter machine | All harnesses run at the same time for the whole run, one trial each, so all see the same load |
| 4 | The task's own 900 s budget killed slow setups and heavy tasks for everyone | Harnesses with fast startup | The same ×2.0 agent and ×1.667 setup multipliers for every harness |
| 5 | A cache bug re-downloaded tasks without their `tests/` folder | Whoever drew the good cache entries | Fresh download plus a pre-flight check that deletes any cached task without tests |
| 6 | Two harnesses report no cost, so cost columns were blank for them | Harnesses that report cost | Estimate cost from tokens at the same per-token price for everyone, and label it as an estimate |
| 7 | Three Genie modes vs one configuration per competitor; the headline was the best of three | **Genie** | One Genie configuration, its default, against the others' defaults. (Genie has since merged its modes into one loop) |

Bias 7 is the one that stings. Reporting the best of three Genie modes against one configuration of everyone else is like rolling three dice and comparing your best roll to someone else's single roll.

We wrote all of this into a protocol and **froze it before the first trial ran**: the scoring rules, the primary metric, and a rule that no metric may be added, changed or dropped after results are seen. Any later change gets appended with a date and a reason. One such amendment happened before launch: a self-audit found that our "graded mean" (the average over trials that got a grade) is biased, because infra failures cluster on the hardest tasks. Under that metric, one Genie mode would have scored a perfect 1.00 in run 2. We demoted it to an upper bound that is never used for ranking.

## What the traces showed

Scores say *that* a harness failed. Traces say *why*. Every trial keeps a full record (each model call, each tool call and its output, token counts), and Genie's also go to Langfuse. Reading Genie's failures turned up five patterns.

**1. Waiting blocked everything else** (`qemu-startup`, 5 of 6 trials hit the time limit). Genie started the VM correctly in the background. It then wrote its own polling script and ran it as a normal blocking command, twice: `timeout 330 python3 watch.py 320` took 321 seconds and the next one took 279. That's **600 of its 900 seconds** spent unable to do anything else. A person would start the VM, check on it now and then, and keep working.

![Timeline of one Genie qemu-startup trial: two blocking polling commands took 321 and 279 seconds, 600 of the 854 seconds the agent ran.](/assets/images/diagrams/agent-benchmarks/qemu-blocking-timeline.svg)

**2. A hidden prompt hung the install** (`polyglot-c-py`). The agent ran `apt-get install` for a compiler. The `tzdata` package asked for a time zone on standard input, and since that input stayed open, the command waited until it was killed, and the run never got the compiler it needed. The command produced no output, so nothing told the agent that a question was waiting.

**3. Busy without progress** (`build-cython-ext`). One trial made 112 tool calls over 603 seconds and used 696k input tokens without passing. It edited a file, rebuilt, hit the same error, made an unrelated edit, and rebuilt again. Our loop detector only caught *identical* repeated calls, so it never fired.

**4. Running out of calls one step before the finish** (`chess-best-move`, plan mode). Our benchmark config capped each run at 40 model calls. Plan mode used up the cap before it had written its answer file. The model had no warning that its tools were about to go away, so it couldn't prioritise saving what it had.

**5. `sed` instead of the edit tool.** 70 to 95% of Genie's tool calls were raw shell commands, many of them `sed` edits. When the edit tool's exact-match check failed on whitespace, the model stopped trusting it and fell back to fragile shell edits.

## What we changed, and where we borrowed from

None of these fixes are new ideas. Each one copies something another harness already does well.

| Failure | Change in Genie | Borrowed from |
|---|---|---|
| Blocking waits | A shell command still running after 2 minutes keeps running in the background. The agent gets the output so far plus a session id, and can check on it or stop it later | Claude Code's 2-minute Bash handoff |
| Hidden prompt | Commands get an empty standard input (EOF), so a question fails fast instead of hanging. A command that stays silent for a long time is flagged to the model | How CI runners and most harnesses run commands |
| Busy, no progress | Loop warnings for back-and-forth edits (A-B-A-B) and for the same call returning the same result 3 times within 8 rounds. Now on at every agent level, not just the top one | Stuck-loop detectors in other coding harnesses |
| Out of calls | Two calls before the tool-less final call, the model is told: "Only two more replies can use tools". A fact, not advice | Plain fairness: tell the model the rules it runs under |
| `sed` instead of edits | When the exact text isn't found, the edit tool falls back to a whitespace-tolerant match and keeps the file's indentation. Ambiguous matches list their line numbers, and the result shows the edited lines | Aider's edit fallbacks |

Measuring also turned up two bugs in our own counting. Plan-step tools were wrapped twice, so every call went through approval, auditing and logging twice, which doubled tool counts in the logs. And a report-script bug made one canary run look like a failure (`rc=1`) when it had solved 4 of 4.

## The part where we caught ourselves

While fixing the chess failure, we started writing a line into Genie's system prompt: before finishing, remove scratch files and make sure the required output files exist. It would have helped on two tasks.

Then we looked at what else had piled up in the same direction:

- The benchmark adapter put an extra **instruction prefix** in front of each task, telling the agent to write deliverable files, and it even mentioned one task's output file by name. **Only Genie got it.**
- Genie's default loop had **forced "keep going" turns** when a reply ended without the expected deliverables, plus a stop reason that sent it back for missing files.
- The benchmark config **capped Genie at 40 model calls and 60 tool rounds**. None of the other harnesses run with caps like that by default, and the cap was one cause of the chess failure.
- The base prompt suggested `max_llm_calls=15` when spawning sub-agents.

Each of these made Genie look better on this benchmark *because it knew what this benchmark checks*. None of them make it better at open-ended work, where nobody says up front which files will be checked. So we stripped them all, from both the product and the benchmark adapter:

- The base prompts are open-ended again. Harness messages to the model state facts ("tools end in two replies") and give no task advice.
- Call limits are opt-in. The default is no cap, the same as the other harnesses.
- The benchmark adapter passes each task's instruction through unchanged, the same as for every other harness.

We expected this to cost Genie some score. A number we have to explain away is worth less than a lower one we can defend. As it turned out, the build measured below solved all 18 without any of it.

## The first "fair" run wasn't fair either

We launched the fair run, and while it was going we stripped the benchmark-shaped hints described above. Then we checked what the running Genie trials had actually received. **Every one of them still had the Genie-only instruction prefix**, because the run had started before the change. On top of that, Genie re-read its config file from disk for each trial, so trials that started after the change ran without the call caps the earlier ones had. One harness, two configurations, in the same run.

The other harnesses' trials in that run were fine. But a comparison where only one side got a hint about what the grader checks isn't a comparison, so we threw that run out. It is not scored anywhere in this post.

The clean run adds three controls:

- **One frozen build.** Every trial runs from a single commit, checked out in its own directory that nothing else touches during the run. No mid-run config changes are possible.
- **The same instruction for everyone.** Before scoring, we check each trial's recorded input and confirm every harness received the task's instruction unchanged.
- **The same tasks, attempts and budgets for everyone.** 6 tasks × 3 attempts. To save time we cut the task list to 3 easy tasks (`regex-log`, `fix-code-vulnerability`, `sqlite-with-gcov`, solved by most harnesses) and 3 hard ones (`chess-best-move`, `build-cython-ext`, `polyglot-c-py`, solved by no harness in run 2). We picked them by how *all* harnesses did, not by Genie's failures, and wrote the list down before the run started. The two qemu tasks are out because, at the time, their test step failed before grading (its package install hit 404s from a stale Debian mirror), so nobody could pass them. That has since cleared: a later Genie run passed `qemu-startup`, so they can come back in the next run. No harness gets extra attempts or re-runs.

## What the traces showed next

Before the numbers, the two changes that shaped the Genie build measured below. Both came from lining up, call by call, what each harness sends the model.

**Tool results as JSON.** Goose and Pi send tool output to the model as plain text, the way a terminal shows it. Genie sent every tool result as a JSON object:

```text
{"shellId":"","status":"completed","output":"Successfully installed cython-3.1.2\n","exit_code":0}
```

That is a short one. Real output has dozens of lines, and in JSON every newline becomes `\n`, every quote `\"`, and every result repeats its field names and empty fields. All of it stays in the conversation and is resent with every later model call. Genie now sends every result as plain text, rendered by its shape: strings as they are, other values as `key: value` lines with empty fields dropped, lists of flat records as tables, images as images. The same result now reads:

```text
status: completed
output: Successfully installed cython-3.1.2

exit_code: 0
```

Our first version of this was an allowlist: plain text for the shell tool and two others, JSON for the rest. It was a point fix that missed every tool not on the list. The version that shipped works from the result's shape, so a new tool gets plain text without anyone remembering to add it. Only what the model sees changed; logs and callbacks still get the structured result.

**Three modes, three loops.** Genie used to ship default, plan and auto as separate engines. Plan and auto kept losing tasks that default solved, through bugs that only existed in their code paths (one ended a run after its first round of work ran out of calls). Genie now runs every request on one loop. Plan and auto are decisions that loop makes per request, not separate configurations, so there is one Genie to benchmark.

We also added a `view_image` tool (the agent could not look at the chess board), and told the shell tool not to wrap a package install in `timeout`, after a killed install left a package manager broken.

### And then we nearly tuned for the benchmark again

Two of the fixes were lines in the system prompt. Reading chess traces, we saw the model call a mate "unique" without checking the other candidate moves. Reading polyglot traces, we saw every harness leave a compiled test binary in the output folder, which the task's checker rejects. So we added two sentences: *when asked for every item that meets a condition, check the candidates with a tool*, and *after your last check, remove scratch files and build outputs you created only to verify*.

Both are reasonable advice for any coding agent, and we are keeping them. But we wrote them while reading failures on these exact tasks, and polyglot-c-py is precisely the task the second sentence is about. So Genie's results on these tasks show that its fixes work; showing that it improved on work nobody has studied needs a held-out task set, which is the next step.

## Results

Genie's numbers come from its latest build: one loop, plain-text tool results, run on all 18 trials. Goose and Pi come from the fair run with the same tasks, attempts, model, endpoint, budgets and unchanged instructions. They were not re-run.

We also added two outside baselines that we had no part in tuning, run later on the same tasks, attempts, model, endpoint and budgets:

- **[mini-swe-agent](https://github.com/SWE-agent/mini-swe-agent)** 2.4.6, the SWE-agent team's minimal agent: one bash command per model call, no other tools.
- **Terminus-2** 2.0.0, Terminal-Bench's own reference agent, which drives the task through a tmux terminal.

Both ran together, three trials each at a time, so about six trial containers shared the machine, as in the fair run. We used Harbor's built-in versions with their default settings.

![Share of attempts solved with 95% Wilson intervals: Genie 100% (18/18), Goose 83% (15/18), Pi 83% (15/18), mini-swe-agent 72% (13/18), Terminus-2 67% (12/18). Genie's interval overlaps every other harness's.](/assets/images/diagrams/agent-benchmarks/results-solve-rate-intervals.svg)

| Harness | Solved (of 18) | Median agent time | Input tokens per solve | Model calls per trial | Cost per solve |
|---|---:|---:|---:|---:|---:|
| Genie (latest) | **18** | **200 s** | 667k | 24.0 | $0.039 |
| Goose 1.61.1 | 15 | 341 s | 747k | 22.4 | $0.043 |
| Pi 1.8.0 | 15 | 318 s | **615k** | 22.2 | $0.038 (est.) |
| mini-swe-agent 2.4.6 | 13 | 603 s | 3,995k | 65.5 | $0.161 (est.) |
| Terminus-2 2.0.0 | 12 | 411 s | 1,363k | 31.7 | $0.078 (est.) |

Genie solved all 18, the only harness to solve every task on every attempt. Three things to keep in mind when comparing it with the others:

- **The intervals overlap.** 18 of 18 has a 95% interval of 82–100%. Goose's and Pi's 15 of 18 reach up to 94%, mini-swe-agent's 13 up to 88% and Terminus-2's 12 up to 84%. Every interval overlaps Genie's.
- **Not the same session.** Genie ran on its own, a day later. The fair run had about six trial containers sharing the machine at any time; Genie's run had about four. CPU-heavy tasks finish faster with less contention, so Genie's time advantage is partly a quieter machine. Tokens and call counts do not depend on load.
- **The tasks are no longer unseen for Genie.** We read Genie's failures on these tasks to find its fixes, as described above.

![Median agent time per trial: Genie 200 s, Goose 341 s, Pi 318 s, mini-swe-agent 603 s, Terminus-2 411 s. Genie ran on a quieter machine.](/assets/images/diagrams/agent-benchmarks/median-agent-time.svg)

![Attempts solved per task: Genie 3/3 on every task; polyglot-c-py was the hardest task for the others (Goose 1/3, Pi 0/3, mini-swe-agent 1/3, Terminus-2 0/3). mini-swe-agent solved no build-cython-ext attempt and Terminus-2 no chess-best-move attempt.](/assets/images/diagrams/agent-benchmarks/results-task-matrix.svg)

polyglot-c-py separates the harnesses most: Goose and mini-swe-agent solved 1 of 3, Pi and Terminus-2 none. It is also the task our second prompt sentence speaks to, so weigh Genie's 3 of 3 there accordingly.

Each baseline also has a task it never solved. mini-swe-agent built the Cython extension all three times, but the repository's own tests failed every time. Terminus-2 hit the time limit on all three chess attempts without writing an answer file.

![Trial outcomes: Genie 18 solved; Goose 15 solved, 2 failed, 1 infrastructure error; Pi 15 solved, 3 failed; mini-swe-agent 13 solved, 4 failed, 1 time limit; Terminus-2 12 solved, 3 failed, 3 time limits.](/assets/images/diagrams/agent-benchmarks/results-outcomes.svg)

The infrastructure fixes held: one trial in 54 never got a fair grade (a Goose process crashed during `sqlite-with-gcov`). In run 2 it was 9 of 30. The baselines' 36 trials had no infrastructure errors.

![Trials that never got a fair grade: 30% (9 of 30) in run 2, 2% (1 of 54) in the fair run.](/assets/images/diagrams/agent-benchmarks/infra-errors-before-after.svg)

### What a solve costs

Solve rates at this sample size say little. Efficiency numbers are steadier, and they show where each harness spends.

![Model calls per trial: Genie 24.0, Goose 22.4, Pi 22.2, mini-swe-agent 65.5, Terminus-2 31.7.](/assets/images/diagrams/agent-benchmarks/model-calls-per-trial.svg)

Genie, Goose and Pi make about the same number of model calls per trial, so the differences between them come from what each call carries. mini-swe-agent makes almost three times as many: each call runs exactly one command.

![Input tokens per solved trial, split into cached and uncached: Genie 667k (45k uncached), Goose 747k (45k uncached), Pi 615k (44k uncached), mini-swe-agent 3,995k (98k uncached), Terminus-2 1,363k (53k uncached).](/assets/images/diagrams/agent-benchmarks/tokens-per-solve.svg)

Pi is still the leanest per solve (615k input tokens), Genie is next (667k) and Goose uses the most (747k). But 93–94% of input tokens were cache hits for every harness, and the uncached part, which is billed at full price, is nearly the same for all three: 44k to 45k per solve. So the cost gap is much narrower than the token gap.

The baselines show what happens without that kind of care. mini-swe-agent resends its whole history on each of its 65 calls, and its largest call reached a median of 62k tokens, so it used about 6 times Genie's input per solve. Terminus-2 keeps its context small (largest call: a median of 18k tokens) but makes more calls and solves fewer tasks, so it still used twice Genie's input per solve. Both had higher cache hit rates (97.5% and 96.1%), which softens the cost but doesn't close the gap.

![Model cost per solved trial: Genie $0.039, Goose $0.043, Pi $0.038 (estimated), mini-swe-agent $0.161 (estimated), Terminus-2 $0.078 (estimated).](/assets/images/diagrams/agent-benchmarks/cost-per-solve.svg)

![Median context growth per model call: Genie 746 tokens, Pi 1,797, mini-swe-agent 572, Terminus-2 845. Goose records no per-call counts.](/assets/images/diagrams/agent-benchmarks/context-growth-per-call.svg)

Each Genie model call adds a median of 746 tokens to the context; each Pi call adds 1,797. Pi still ends up leaner overall because its first call is far smaller: about 1k tokens against Genie's 4k, the system prompt and tool definitions sent before the agent has done anything. That 4k is Genie's next target. Both baselines start small too, at about 1k tokens: with one tool or none, there is little to describe.

![Size of the first model call: Genie about 4k tokens, Pi about 1k, mini-swe-agent about 1k, Terminus-2 about 0.9k.](/assets/images/diagrams/agent-benchmarks/first-call-size.svg)

CPU and memory are per trial container and include everything the agent ran (compilers, test suites, builds), not just the harness.

![CPU-seconds per trial: Genie 170, Goose 236, Pi 284, mini-swe-agent 674, Terminus-2 340.](/assets/images/diagrams/agent-benchmarks/cpu-seconds-per-trial.svg)

![Peak memory per trial: Genie 420 MiB, Goose 700 MiB, Pi 866 MiB, mini-swe-agent 1,832 MiB, Terminus-2 1,148 MiB.](/assets/images/diagrams/agent-benchmarks/peak-memory-per-trial.svg)

Genie is a single Go binary, and memory shows it: about half of Goose's or Pi's peak per trial. CPU time is closer, because most of it is the builds and tests the agent runs, and the quieter machine helps Genie here too. The baselines' figures say more about their tasks than about their harnesses. Terminus-2 calls the model from Harbor's own process, outside the container, so its harness barely shows in these numbers. mini-swe-agent runs inside the container as a Python process, and its median trial ran three times as long as Genie's.

### The traces still had work in them

Reading this run's traces turned up the next fix straight away. **12 of Genie's 14 failed tool calls were file tools refusing a path inside the workspace.** The agent saw `/app/...` in shell output and passed that absolute path to the file tools, which only accepted relative paths. The first failure was usually `list_file /app`, when `/app` *was* the workspace. After the error, the model guessed a relative name like `app/bottle.py`, which failed too.

![Genie's failed tool calls in the latest run: 12 of 14 were file tools refusing a path inside the workspace.](/assets/images/diagrams/agent-benchmarks/tool-failures.svg)

The underlying framework already accepted absolute paths inside the workspace for reads, but not for writes, listings or searches. We fixed it at the source: an absolute path inside the workspace now resolves like its relative form, a path that leaves the workspace through a symlink is still refused, and so is anything outside it. A two-task smoke test after the change passed 4 of 4 with no path errors. This fix is not in any number above.

### What shipped after this run

The fixes above came from these traces. Two more landed after the run, aimed at the slowest failure in run 2, the agent that spent 600 of its 900 seconds blocked on its own polling script. None of them is in any number above.

- **Waiting without blocking.** `read_bash` takes an `until` pattern: it returns as soon as a background command's new output matches it, so the agent starts a VM or a build and waits for "login:" or "Successfully built" instead of sleeping and re-reading.
- **Durable monitors, on by default.** For longer waits, the agent describes what to watch (a file, a background process, a CLI command, or a read-only metrics or log query) and when to wake up, then stops spending model calls until it fires. The wait is stored, so it survives Genie itself restarting: we killed Genie with `kill -9` in the middle of a wait on a Prometheus query, restarted it, and the original request finished when the signal changed.

## What we measured, and what we didn't

**Measured, per trial:** pass or fail from the task's own tests, the outcome type (solved, failed, agent time limit, infrastructure error), time spent in setup and in the agent, input, cached and output tokens, cost where the harness reports it, each model and tool call where the harness records them, and container CPU and memory every 5 seconds.

**Not claimed:**

- **This is not a general ranking of these harnesses.** It's one model, one machine, and 6 tasks from a sample suite. A different model or a full suite could reorder everything.
- **Genie's run was separate from the others'.** Same tasks, model, budgets and instructions, but a different day, a quieter machine, and tasks we had already studied. Compare with that in mind.
- **Competitor versions float.** Harbor installs Goose, Pi and mini-swe-agent at whatever version their installers give, so a re-run next month may not get the same versions. We record the version of each trial.
- **Defaults aren't best.** Each competitor runs in its default configuration. Their authors could probably tune them for this suite. We deliberately didn't tune ours either.
- **Records are uneven.** Pi records prompt tokens per step; Goose records only trial totals, so it has no per-call numbers. Genie's own traces cut long prompt and tool bodies to a few kilobytes, so counts and timings are complete but the text of the longest prompts is not. Every solve, time and token total here comes from the trial records each harness writes locally.
- **Pi, mini-swe-agent and Terminus-2 report no cost.** We fitted three per-token prices (uncached input, cached input, output) to Genie's and Goose's reported costs on the same model and endpoint. The fit reproduces both within 1%. We used it to price the other three and labelled those costs as estimates. A single price per input token would overcharge harnesses with higher cache hit rates.
- **The baselines ran on a third occasion.** Same tasks, attempts, model, endpoint and budgets as the fair run, a similar load of about six containers, but a different day. For part of their run, a short two-task check of Genie also ran on the machine.
- **We checked our own fixes separately.** While developing them, we re-ran Genie alone on the tasks it had failed. Those runs are excluded from every comparison here. They only told us whether a fix worked at all.
- **We built one of the harnesses.** We've tried to control for that with a frozen protocol, defaults everywhere, and publishing our own mistakes. You should still weigh it.

## What we learned

1. **Report intervals, not dots.** With 18 binary outcomes, 18/18 against 15/18 still overlaps. If you can't afford more attempts, at least show how wide the uncertainty is.
2. **An error is not a zero.** Separate "the agent tried and failed" from "the agent never got a fair start". Otherwise you're benchmarking your Docker setup. Fixing the rig took infrastructure errors from 9 of 30 trials to 1 of 54. And when a harness fails the easiest task every time, read its log before believing the score.
3. **Write the rules down before you look.** Pre-registration is cheap: one markdown file, frozen before the first trial. It stopped us from picking whichever metric happened to make us look good.
4. **Measure the cost of a solve, not only the solve.** Solve rates barely move at this sample size. Tokens per solve, per-call context growth and first-call size point at specific code to change.
5. **Look at what the model reads, not what your code returns.** Our tool results were tidy structs in code. On the wire they were escaped JSON, resent on every later call. Diffing the bytes each harness sends, call by call, found the biggest win in this exercise.
6. **Fix the shape, not the instance.** Our first plain-text fix was an allowlist of three tools; the fix that stuck works from the result's shape. The path bug was the same story: a wrapper that rewrote paths for three tools left the rest broken, and the fix belonged one layer down.
7. **Fewer modes, fewer bugs.** Three loops meant three sets of bugs, and two of them only showed up on hard tasks. One loop that decides per request is easier to test and to benchmark.
8. **Once you read a task's failures, it's no longer a blind test.** Every fix drawn from these traces makes the next run on these tasks less informative about work nobody has studied. 18 of 18 shows the fixes hold on every attempt; a held-out set that nobody on the team reads is how we'll show the gain carries over.
9. **Borrow shamelessly.** Plain-text results, background shells, stuck-loop detection, forgiving edits, an image tool: every fix that worked had already shipped somewhere else.

## Reproduce it

Genie's source isn't public yet, and neither is the runner we used. You can still run the same comparison with public pieces. Every harness here runs on [Harbor](https://github.com/laude-institute/harbor), where Goose and Pi are built-in agents. For Genie, [genie-harbor](https://github.com/sks/genie-harbor) is a small public Harbor agent: it downloads the released Genie (the build `brew install stackgenhq/homebrew-stackgen/genie` installs) into each task container and drives it over the Agent Client Protocol.

The shared settings are six task ids, three attempts, and the two timeout multipliers:

```bash
COMMON="--n-attempts 3 \
  --agent-timeout-multiplier 2.0 --agent-setup-timeout-multiplier 1.667 \
  -i regex-log -i fix-code-vulnerability -i sqlite-with-gcov \
  -i chess-best-move -i build-cython-ext -i polyglot-c-py"

# Goose and Pi, against any OpenAI-compatible endpoint
harbor run -d terminal-bench-sample@2.0 $COMMON -a goose -m openai/glm-5.3-flash \
  --ae OPENAI_API_KEY=$KEY --ae OPENAI_BASE_URL=$URL \
  --ae GOOSE_PROVIDER=openai --ae GOOSE_MODEL=glm-5.3-flash
harbor run -d terminal-bench-sample@2.0 $COMMON -a pi -m openai/glm-5.3-flash --ak model_api=openai-completions \
  --ae OPENAI_API_KEY=$KEY --ae OPENAI_BASE_URL=$URL

# The outside baselines. Terminus-2 calls the model from the Harbor process,
# so its key goes in Harbor's own environment
harbor run -d terminal-bench-sample@2.0 $COMMON -a mini-swe-agent -m openai/glm-5.3-flash \
  --ae OPENAI_API_KEY=$KEY --ae OPENAI_BASE_URL=$URL --ae OPENAI_API_BASE=$URL
OPENAI_API_KEY=$KEY harbor run -d terminal-bench-sample@2.0 $COMMON -a terminus-2 \
  -m openai/glm-5.3-flash --ak api_base=$URL

# Genie, from a clone of sks/genie-harbor, with MODEL=openai/glm-5.3-flash
# and the same OPENAI_API_KEY / OPENAI_BASE_URL in its .env
./run-local.sh $COMMON
```

genie-harbor reaches Genie through a different Harbor adapter from the one we used, so expect its numbers to be close to ours rather than identical. Start every harness at the same time on the same machine, so they all see the same load. The charts in this post are generated from Harbor's per-trial `result.json` files by a small script, so every solve, time and token number can be traced back to a trial.

---

## Related reading

- [Benchmarking Our Go AI Agent Harness Against Goose, OpenHuman, OpenCode, and Mini-SWE-Agent (With Zero Config)](/blog/benchmarking-ai-agent-harnesses-zero-config-lessons-go/): the earlier zero-config benchmark on seven small tasks, measured at the HTTP wire.
- [Fair Agent Evals: Don't Compare Planner vs Single-Agent Until Tools Match](/blog/fair-agent-evals-before-performance/): the same fairness rules applied to modes inside one harness.
- [Treat Every Agent Task Like Surgery: A Pre-Op Checklist for AI Agent Harnesses](/blog/pre-op-checklist-ai-agent-harness/): the failures from the first Terminal-Bench runs that started this work.
- [Flavours: Getting 4× More Out of Every LLM Token in a Generic Agent Harness](/blog/harness-flavours-faster-cheaper-llm-inference/): where the expensive part of a job is learning the environment, not solving a short task.
