---
layout: post
title: "Why Your AI Agent's Bill Jumped: Prompt Caching and Cache Breaks, With the Math"
date: 2026-12-15 09:00:00 -0800
description: "How agents break the prompt (KV) cache, what each break costs over a 20-turn session (a timestamp in the system prompt costs 9x), and a 30-line script that prints your cache hit rate."
tags: [ai-agents, prompt-caching, context-engineering, llm, tokenomics, beginners]
permalink: /blog/prompt-caching-for-beginners/
faqs:
  - question: "How much does a broken prompt cache cost an AI agent?"
    answer: "In a 20-turn session on Claude Opus 5.5 list prices, with a 20K-token prefix growing 2K per turn, a healthy cache costs about $0.43 in input tokens. A timestamp at the top of the system prompt raises that to about $3.90, which is 9x and more than not caching at all, because every turn pays the cache-write premium."
  - question: "Why did my agent get more expensive after I stepped away?"
    answer: "Caches expire. On Anthropic's API the default cache lives about 5 minutes after it was last used. In the 20-turn example, one 10-minute pause adds about 40% to the session's input cost."
  - question: "How do I know if prompt caching is working?"
    answer: "Read the usage numbers on each response. On Anthropic's API, cache_read_input_tokens is what you got from the cache. If it stays at zero across repeated requests with the same prefix, something is breaking the cache. The cache_check.py script in this post prints the hit rate per call."
  - question: "Does context compaction break the prompt cache?"
    answer: "Yes, once: summarizing history rewrites everything after the system prompt, so the next turn pays a full cache write. It pays off only when the session runs long enough for the smaller prompt to save more than that one rewrite."
---

**Summary.** If you've ever watched an AI agent's cost double for no obvious reason, there's a good chance prompt caching quietly stopped working. This post explains caching with no jargon, lists the six everyday mistakes that break it, and gives you a short script that prints your cache hit rate so you can see what's happening instead of guessing.

*As of December 2026. Prices and limits change; check your provider's pricing page before quoting numbers.*

## The one idea you need

An agent sends the model a lot of the same text on every turn: the system prompt, the list of tools, and the whole conversation so far. Only the last bit is new.

Prompt caching lets the provider say "I've already processed this beginning, I'll reuse it." You pay much less for the reused part. On Anthropic's API, a cache read costs roughly a tenth of the normal input price or less depending on the model. Writing to the cache costs a little more than normal (about 1.25x for the default 5-minute cache).

The catch is in the word **beginning**. The cache matches from the very first byte, left to right, and stops at the first difference. Change one character near the top and everything after it is recomputed at full price.

```text
Request 1:  [tools][system prompt][turn 1][turn 2]           <- written to cache
Request 2:  [tools][system prompt][turn 1][turn 2][turn 3]   <- reuses everything up to turn 2
Request 3:  [tools][system prompt + 10:42am][turn 1]...      <- differs at the system prompt: almost nothing reused
```

That's the whole mental model. Everything below is just ways people accidentally do request 3.

## Six everyday ways to break the cache

| Mistake | Why it breaks | Fix |
| --- | --- | --- |
| Putting the current time in the system prompt | The text changes every request, near the top | Put the time in the latest user message instead, or round it to the day |
| Building the tool list from a dict or set with no fixed order | Same tools, different order, different bytes | Sort tools by name before sending |
| Adding or removing tools mid-conversation | Tools come first, so this changes byte 0 | Keep the tool list fixed for the whole session |
| Editing or trimming earlier messages | The middle of the prefix changes | Only append. Summarize old turns rarely and on purpose |
| Switching model or settings mid-session | Caches belong to one model; some settings are part of the prompt too | Pick the model and settings once per session |
| Going quiet for longer than the cache lives | Default cache entries expire after about 5 minutes without use | Accept it, use the longer 1-hour cache option, or send a cheap keep-alive |

The last one is the "coffee break" bill. Every request refreshes the timer, so an agent that's actively working keeps its cache warm on its own. It's the pauses that cost you.

You're not alone in this. A quick look at GitHub turns up whole projects built just to keep Claude Code's cache warm during breaks or to flag when a send will be "cold": status-line meters, cache-warmers, even proxies that strip cache-busting bytes out of requests before they reach the model. When people build tools for a problem, it's real.

## What each break costs: a 20-turn session, worked out

"It costs more" is vague, so here is the arithmetic. Take an agent with a 20K-token prefix (tools plus system prompt) that adds 2K tokens per turn (your message, its reply, a tool result). Over 20 turns it sends 780K prompt tokens in total. Using Claude Opus 5.5 list prices as of December 2026 ($4.00 per million input tokens, $0.20 per million cache reads, $5.00 per million 5-minute cache writes), input cost comes out like this:

| Scenario | Input cost | vs. healthy |
| --- | --- | --- |
| Healthy cache, appends only | $0.43 | 1.0x |
| Healthy, one summary compaction after turn 10 | $0.52 | 1.2x |
| Healthy, one 10-minute break before turn 10 | $0.61 | 1.4x |
| No caching at all | $3.12 | 7.2x |
| Timestamp at top of system prompt | $3.90 | 9.0x |

Output tokens are the same in every row, so they're left out. These numbers come from a 25-line calculation, not a live benchmark; [the script is here](#the-cost-script) so you can plug in your own prefix size and prices.

Three things jump out:

- **A broken cache is worse than no cache.** With caching on but the prefix changing every turn, you pay the 1.25x write premium on everything and never collect the cheap reads. That's the bottom row.
- **One coffee break is cheap.** It costs one full rewrite, not the whole session. Breaks only hurt when they keep happening.
- **Compaction isn't free.** Summarizing history at turn 10 rewrites the cache once. In a 20-turn session that costs a little more than just carrying the history. Compaction starts to pay off in longer sessions, where the smaller prompt is read many more times. That trade-off is the subject of [cache-aware context compaction](/blog/cache-aware-context-compaction-kv-cache-ccr/).

## Measure it in 30 lines

Don't trust a feeling. Every response tells you how many input tokens came from the cache. On Anthropic's API there are three numbers:

- `input_tokens`: the part that was not cached
- `cache_creation_input_tokens`: the part written to the cache this time
- `cache_read_input_tokens`: the part read back from the cache

Your total prompt size is the sum of all three. A common surprise: `input_tokens` looks tiny on a long session because most of the prompt came from the cache. That's good news, not a bug.

This script sends the same long system prompt twice and prints the numbers. Run it once as is, then uncomment the timestamp line and run it again to watch the cache break.

```python
# cache_check.py  -  pip install anthropic, then: ant auth login (or set ANTHROPIC_API_KEY)
import datetime
import anthropic

client = anthropic.Anthropic()

# Needs to be long enough to cache; very short prompts are silently skipped.
SYSTEM = "You are a helpful SRE assistant.\n" + ("Runbook line about checking pod status.\n" * 400)

def ask(question: str) -> None:
    system = SYSTEM
    # system = f"Current time: {datetime.datetime.now()}\n" + SYSTEM   # <- uncomment to break the cache
    resp = client.messages.create(
        model="claude-opus-5-5",
        max_tokens=200,
        cache_control={"type": "ephemeral"},   # let the API place the cache marker for us
        system=system,
        messages=[{"role": "user", "content": question}],
    )
    u = resp.usage
    total = u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens
    hit = u.cache_read_input_tokens / total if total else 0
    print(f"uncached={u.input_tokens:>6}  written={u.cache_creation_input_tokens:>6}  "
          f"read={u.cache_read_input_tokens:>6}  hit rate={hit:.0%}")

ask("Which pods should I check first?")
ask("And after that?")
```

What you should see:

- **Run as is:** the first call writes most of the prompt to the cache, the second reads it back. Hit rate on the second call is high.
- **With the timestamp line:** the second call writes again instead of reading. Hit rate stays near zero. That's request 3 from the diagram.

If you use OpenAI instead, the idea is the same: caching is automatic for long prompts, and the response's `usage.prompt_tokens_details.cached_tokens` tells you how much was reused.


<a id="the-cost-script"></a>
### The cost script

```python
# cache_cost.py - input-token cost of a 20-turn agent session under different cache behaviour.
BASE, READ, WRITE = 4.00, 0.20, 5.00   # $/MTok: input, cache read, 5-minute cache write (Claude Opus 5.5, Dec 2026)
PREFIX, STEP, TURNS = 20_000, 2_000, 20

def prompt(n): return PREFIX + STEP * (n - 1)

def run(kind):
    cost, cached = 0, 0
    for n in range(1, TURNS + 1):
        p = prompt(n)
        if kind == "nocache": cost += p * BASE; continue
        if kind == "bust":    cost += p * WRITE; continue          # prefix changes every turn
        if kind == "break" and n == 10: cached = 0                # cache expired during a pause
        if kind == "compact" and n >= 11:                         # history replaced by a 6K summary
            p = PREFIX + 6_000 + STEP * (n - 11)
            if n == 11: cached = 0
        reuse = min(cached, p)
        cost += reuse * READ + (p - reuse) * WRITE
        cached = p
    return cost / 1e6

for k in ["ok", "compact", "break", "nocache", "bust"]:
    print(f"{k:8} ${run(k):.2f}  {run(k) / run('ok'):.1f}x")
```

## A five-minute checklist for your own agent

1. Log the three usage numbers on every model call. If you log nothing else, log these.
2. Compute hit rate per session. A healthy multi-turn agent usually reads most of its prompt from the cache after the first turn.
3. Search your prompt-building code for `now()`, `uuid`, random ids and unsorted maps near the top. Move them to the end.
4. Make sure the tool list is sorted and doesn't change mid-session.
5. Add one test: send the same request twice and assert the second one has `cache_read_input_tokens > 0`. Caching usually breaks months later, when someone adds "just one small field" to the system prompt. A test catches that; your invoice catches it later.

## Where to go next

This post is the gentle version. If you want the details:

- [Prompt Caching for AI Agents Is an Architecture Problem](/blog/prompt-caching-ai-agents/): why stable prefixes and early compaction matter more than any single setting.
- [Cache-Aware Context Compaction](/blog/cache-aware-context-compaction-kv-cache-ccr/): how we cut agent token use 2.6x by keeping prefixes byte-stable and replacing truncation with retrievable handles.

## Sources

- Anthropic prompt caching documentation: [platform.claude.com](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- OpenAI prompt caching guide: [platform.openai.com](https://platform.openai.com/docs/guides/prompt-caching)
