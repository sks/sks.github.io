---
layout: post
title: "Redacting Secrets Without Blinding Your Coding Agent: Precision-First PII Redaction in Go (and Why We Didn't Use a Library)"
date: 2026-12-04 16:00:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 92
description: "Our agent's PII redaction layer was hiding file paths, git SHAs and even the task instructions from the model, which made Plan Mode take twice as long. We rebuilt it as a precision-first engine, evaluated Betterleaks and wuming as replacements, borrowed what worked from gitleaks, detect-secrets, Edge Delta and Grafana, and measured the result: 503 false-positive placeholders down to 0, with no credential reaching the model."
image: /assets/images/diagrams/go-agents/precision-first-pii-redaction-before-after.svg
tags: [ai-agents, go, security, privacy, benchmarking, open-source]
permalink: /blog/precision-first-pii-redaction-coding-agents-go/
faqs:
  - question: "Why does over-redaction hurt a coding agent?"
    answer: "A coding agent works on file paths, identifiers, commit SHAs, UUIDs and the exact wording of its instructions. If the redaction layer replaces those with placeholders, the model cannot open the right file or follow the task, so it spends extra turns and reasoning tokens working around the gaps. In our benchmark, hiding paths and identifiers roughly doubled Plan Mode wall time (135 s vs. 62 s for the same 7 tasks)."
  - question: "Why is Shannon entropy alone a bad secret detector for agent traffic?"
    answer: "Source code is full of long, varied tokens: paths, CamelCase identifiers, hashes, UUIDs, base64 fixtures. Many of them clear an entropy threshold, so an entropy-only scanner hides them as secrets. Aikido's benchmark on the CredData set measured 21% precision for entropy alone. Detection needs structure first (known key formats, credential-named keys, validated personal data), with entropy only as a narrow, last-resort check."
  - question: "Can I use gitleaks or Betterleaks to redact text before it reaches an LLM?"
    answer: "You can embed Betterleaks (the maintained successor to gitleaks) as a Go library, and its vendor rules are precise. In our evaluation it did not cover personal data, missed short credentials such as --password flags and quoted client secrets, flagged pagination cursors, scanned real Go source at about 2 MB/s, and added about 15 MB to the binary. Some of its rules also make live HTTP calls to vendors to validate a found key, which a redaction layer must never do."
  - question: "How do you give tools the real secret if the model only sees a placeholder?"
    answer: "Record an exact (placeholder, original value) pair for every redacted span when building the model request. When the model calls a tool with a placeholder in its arguments, replace it with the original value just before the tool runs. Because the pairs come from detected spans rather than from diffing redacted and original text, the restoration is exact."
---

Our coding agent was slow on a benchmark, and the cause turned out to be its privacy layer. Before every model call, a PII redaction step scanned the conversation and replaced anything that looked secret with a placeholder like `[HIDDEN:a1b2c3]`. It was hiding file paths, git SHAs, UUIDs, and parts of the task instructions themselves. The model spent its turns working around holes in its own context.

This post covers how we found it, why the scanner was not production-grade, whether a maintained library could replace it, what we built instead, and what changed on the wire.

**Key takeaways**

- **Over-redaction is a correctness bug, not a safe default.** Hiding paths and identifiers roughly doubled Plan Mode wall time (`135 s` vs. `62 s`) and raised output tokens by 54%.
- **Entropy is a last resort, not a detector.** Detect known credential formats first, then values of credential-named keys, then validated personal data, and only then unlabeled random tokens.
- **No maintained library fit.** Betterleaks has excellent vendor rules but no PII, misses short credentials, ran at `2 MB/s` on real source code, and added `~15 MB`. wuming flagged ordinary numbers in code as postal codes.
- **Benchmark your scanner on real input.** Our engine ran at `93 MB/s` on a synthetic sample and `3 MB/s` on real Go source. Scanning only the lines that contain each rule's hint brought real-source throughput to `55 MB/s`.
- **Result:** `503` false-positive placeholders down to `0` across 42 runs per build, the same token cost, and no credential reaching the model.
{: .key-takeaways}

![Precision-first redaction: Plan Mode wall time, placeholders sent to the model, scan throughput, and total tokens, before vs. after](/assets/images/diagrams/go-agents/precision-first-pii-redaction-before-after.svg)

---

## 1. The Symptom: Plan Mode Took Twice as Long as It Should

We were rerunning our [zero-config benchmark against Goose](/blog/benchmarking-ai-agent-harnesses-zero-config-lessons-go/): same model (`glm-5.3-flash`), no config files, seven coding tasks, every request metered by a local HTTP proxy. Plan and Auto Modes were noticeably slower than Simple Mode, and their completions were much longer.

The proxy captured the exact messages the model received. An illustration of the pattern we found:

```text
open [HIDDEN:9b03de] at commit [HIDDEN:71c2aa]
Fix the bug so all unit tests pass [HIDDEN:4f1a2c] …
```

Three things were going wrong:

1. **Paths and identifiers over 12 characters looked random enough to hide.** The scanner was entropy-based, and a long path or a git SHA clears an entropy threshold easily.
2. **Prose was parsed as key-value pairs.** The tokenizer treated words that contain `pass`, `auth`, `sign` or `token` as keys and hid the words after them. "So all unit tests **pass**. Do not modify any file under tests/" lost the second half of the instruction.
3. **The agent compensated.** With holes in its context, the model reasoned at length about what the hidden values might be, re-listed directories, and asked for files it could not name.

A first fix stopped redacting file paths and code identifiers. Same harness, same tasks:

| Mode | Wall time | Total tokens | Output tokens |
| :--- | :---: | :---: | :---: |
| Plan, paths masked | 135.2 s | 128,439 | 14,695 |
| **Plan, paths visible** | **62.2 s (-54%)** | **93,582 (-27%)** | **9,555 (-35%)** |
| Auto, paths masked | 71.2 s | 106,397 | 9,210 |
| **Auto, paths visible** | **39.5 s (-45%)** | **83,390 (-22%)** | **5,692 (-38%)** |

*(Single runs in different time windows. The Goose control moved from 43.5 s to 35.5 s between them, so part of the wall-time change is model latency. The token and output reductions are not.)*

That fixed the symptom. It did not fix the design.

---

## 2. Why the Scanner Was Not Production-Grade

After the path fix, the model still received **225 placeholders** across one benchmark pass, and none of them were credentials. Looking closer at the scanner (an open-source entropy tokenizer) turned up four structural problems:

- **Allowlist beat context.** Safe-pattern regexes were checked before the key context, so `api_key=deploy_regression_value` passed through unredacted because the value matched a "looks like an identifier" allowlist. That was a leak, not just noise.
- **Prose was parsed as code.** The word-level state machine had no idea whether it was reading a config line or a sentence.
- **Process-global mutable configuration.** Every caller shared one mutable policy, with no clean way to swap it while redaction was running.
- **Rehydration by diffing.** To give tools the real values back, the code reconstructed (placeholder, original) pairs by aligning redacted text against original text. That is fragile when two secrets sit next to each other or a value repeats.

Precision problems at the boundary of an LLM are not cosmetic. Every false positive costs model turns, and every false negative sends a credential to a third party.

---

## 3. Should We Use a Maintained Library Instead?

Before writing our own, we evaluated the two strongest maintained Go options against one labeled corpus. The corpus had 27 benign samples a coding agent must see verbatim (task instructions, paths, test code, SHAs, UUIDs, digests, `max_tokens=16384`, `${API_KEY}`, pagination cursors) and 15 credentials and personal-data samples that must be hidden.

- **gitleaks** is out: its README now says it is feature-complete and will receive only security patches.
- **[Betterleaks](https://github.com/betterleaks/betterleaks)** is the successor from the gitleaks author: MIT, pure Go, embeddable. Stable v1 embeds through `detect.DetectString`; the cleaner v2 SDK is still a release candidate.
- **[wuming](https://github.com/taoq-ai/wuming)** is an MIT Go PII library with 75+ detectors across 14 locales.

| | Betterleaks v1.10 | wuming v0.13 | Our engine |
| :--- | :--- | :--- | :--- |
| Personal data (email, card, SSN, phone) | not in scope | yes | yes, with validators |
| Benign coding text flagged | pagination cursor, `changeme` | `16384` and `2026` as postal codes, digit groups as national IDs, `git@github.com` as an email | none |
| `--password …`, quoted low-entropy client secret, `Bearer` header, `postgres://user:pw@` | missed | missed | caught |
| Real Go source, 1.2 MB | 2.0 MB/s | — | 55 MB/s |
| Binary cost | +15 MB, ~200 packages | small, zero deps | none |

Two findings changed how we read that table:

1. **Betterleaks was stricter than us, and right.** Some of its "misses" were our fixtures being unrealistic. Real AWS access key IDs are base32 (`A-Z` and `2-7`) and our fixture contained `8` and `9`. Real Anthropic keys have a fixed length and an `AA` suffix. We fixed the fixtures.
2. **Its rules can phone home.** Many Betterleaks rules carry a `validate` expression that calls the vendor's API with the found key to check whether it is live. On the embedding path we tested, the validation pool was off. But a redaction layer that ever sends a user's secret to a third party is worse than no redaction layer, so adopting it would mean pinning that guarantee forever.

Neither library provides what is specific to an agent anyway: deterministic placeholders, exact rehydration for tool calls, per-agent overlay rules, and log integration. We kept the engine, and took the ideas.

---

## 4. The Design: Detect by Structure, Fall Back to Entropy Last

The engine finds **spans** over the original text in four tiers, merges overlapping spans, and replaces each span with a salted HMAC placeholder. Because every replacement comes from a known span, the (placeholder, original) pairs are exact, and tools get the real value back before they run.

```mermaid
flowchart LR
    T["Text"] --> K["1. Known formats\nAWS, GitHub, Slack, LLM keys,\nJWT, PEM, Bearer/Basic, URL passwords"]
    T --> V["2. Credential-named keys\npassword=, api_key:, --password,\nJSON nested in strings"]
    T --> P["3. Personal data\nemail, Luhn card, SSN, E.164 phone"]
    K --> M["Merge spans"]
    V --> M
    P --> M
    T --> F["4. Fallback: unlabeled random tokens\n(skips anything already covered)"]
    F --> M
    M --> R["[HIDDEN:hmac6] + exact rehydration pairs"]
```

What each tier borrows, and from where:

- **Literal prefilters (gitleaks / Betterleaks).** Each known-format rule has hint literals (`ghp_`, `sk-`, `eyJ`, `-----BEGIN`). A rule only runs when a hint is present. We went one step further: it runs only on the *lines* that contain the hint (Section 5).
- **Credential keys matched as whole components (gitleaks keywords, detect-secrets denylist).** Keys are split on `_ - .` and camelCase, then matched on whole parts, so `max_tokens`, `author` and `passes` never match, and `ssn` matches `user_ssn` but not `className`. Keys that describe a credential rather than hold one (`password_file`, `token_ttl`, `api_key_env`) are skipped.
- **Indirect references are not secrets (detect-secrets).** `${API_KEY}`, `{{ .Values.token }}`, `token = request.headers.get(...)` and `client_secret = self.settings.client_secret` stay visible. So do type annotations (`password: str`) and documentation placeholders (`your_api_key`, `changeme`, AWS's `…EXAMPLE` keys).
- **Some "tokens" are not credentials (Edge Delta, gitleaks allowlist).** Pagination cursors (`next_token`, `pageToken`), CSRF tokens and public keys are shielded even from the fallback tier. Hiding a cursor breaks every paginated tool.
- **Personal data needs validators (Edge Delta).** Card numbers must pass Luhn, SSNs follow the SSA's never-issued rules, phone numbers need 8–15 digits, and `git@github.com` is not a person's email.
- **Don't touch reasoning blocks (Grafana).** We redact user and tool messages only. Editing provider thinking blocks invalidates their signatures.
- **Entropy only as the last tier.** A token qualifies only if it mixes character classes the way generated keys do, switches class often, and has near-maximal entropy for its length. Hex strings never qualify: SHAs, digests and UUID parts are identifiers the agent needs. A configurable allowlist relaxes *only* this tier, so it can never unmask a credential found by tiers 1–3.

Two more properties matter in production. Policy is an immutable engine swapped atomically, so concurrent redaction sees either the old policy or the new one. And placeholders are keyed with a salt, so whoever receives `[HIDDEN:…]` cannot brute-force a short password back out of a plain SHA-256 prefix.

---

## 5. Benchmark Your Scanner on Real Input

Redaction runs on every log line and every model call, so speed matters. Our first engine scanned a synthetic 25 KB sample at 2 MB/s. Profiling pointed at regexes that start with an alternation (Go's RE2 cannot use a literal prefix, so it runs the NFA at every byte). Replacing them with linear byte scanners and adding hint prefilters reached **93 MB/s**.

Then we ran it on 1.2 MB of real Go source and got **3 MB/s**.

The synthetic sample contained almost no hint literals. Real source code, especially code that handles credentials, contains `sk-`, `@`, `eyJ` and `Bearer` somewhere in nearly every file, so every gated regex still ran over the whole megabyte. The fix was to narrow the window: each single-line rule now runs only on the lines that contain its hint (PEM blocks, the one multiline format, still scan in full). Real-source throughput went to **55 MB/s**, and a single log line takes about **2 µs**.

The lesson is not specific to redaction: **a benchmark input that doesn't trigger your prefilter measures the prefilter, not the scanner.**

---

## 6. Results: Old Scanner vs. New Engine, Same Window

To keep model latency out of the comparison, we ran the old build (paths already visible, old scanner) and the new build side by side, alternating harnesses, for two rounds, with round two in reverse order. Goose ran as an untouched control. That's 7 tasks × 3 modes × 2 rounds per build.

| Mode | Pass | Wall time (old → new) | Total tokens (old → new) | `[HIDDEN:]` sent to model (old → new) |
| :--- | :---: | :---: | :---: | :---: |
| Simple | 14/14 → 14/14 | 139.5 s → **115.8 s** | 164.8k → 165.2k | 159 → **0** |
| Plan | 14/14 → 14/14 | 204.5 s → **167.3 s** | 184.7k → 189.6k | 188 → **0** |
| Auto | 14/14 → 14/14 | 136.7 s → **126.2 s** | 181.7k → 179.4k | 156 → **0** |
| Goose (control) | 14/14 | 159.1 s | 166.9k | 0 |

### Honest takeaways from the data

1. **Placeholders: 503 → 0, with no leak.** We checked the captured traffic: none of the tasks contained a real credential, so every one of the 503 was a false positive. No credential pattern appears in the new build's traffic either.
2. **Tokens didn't move (±3%).** The expensive masking (whole paths and instructions) was already gone after the first fix. The remaining ~12 short placeholders per task were too small to show up in token counts. This change makes redaction correct and safe; it doesn't make the agent cheaper.
3. **Wall time: −15% in total, but not proven.** The new build made the same number of LLM calls, so the difference is per-call model latency. Round two favored the new build in every mode; round one was mixed (Plan −19%, Simple flat, Auto +8%). We report it, but we don't bank on it.
4. **Against Goose:** Simple Mode now matches Goose on tokens (`165.2k` vs. `166.9k`) and was faster in this window.

---

## 7. A Checklist for Redaction at the LLM Boundary

1. Capture what the model actually receives, and count placeholders per task. If benign tasks have any, you have false positives.
2. Detect by structure first: known formats, then credential-named keys, then validated personal data. Entropy goes last.
3. Match key names on whole components, and skip keys that describe a credential (`_file`, `_ttl`, `_env`, `_id`).
4. Leave references, interpolations, type annotations, code expressions and documentation placeholders alone.
5. Never hide hex hashes, UUIDs, paths or pagination cursors in an agent that works on code.
6. Let allowlists relax only the fallback tier.
7. Build rehydration pairs from detected spans, never by diffing text.
8. Salt placeholder hashes.
9. If you embed a scanner library, make sure no rule can send a found secret anywhere.
10. Benchmark on real, hint-dense input, and run the old and new builds interleaved in the same time window.

---

## External Docs & Research Cited

- Betterleaks — [GitHub repository](https://github.com/betterleaks/betterleaks) · Aikido, [*Betterleaks, the gitleaks successor*](https://www.aikido.dev/blog/betterleaks-gitleaks-successor)
- Aikido — [*Rare, Not Random: Using Token Efficiency for Secrets Scanning*](https://aikido.dev/blog/token-efficiency-secrets-scan)
- gitleaks — [GitHub repository and default rules](https://github.com/gitleaks/gitleaks)
- Yelp — [*detect-secrets*](https://github.com/Yelp/detect-secrets)
- GitHub — [*Behind GitHub's new authentication token formats*](https://github.blog/engineering/platform-security/behind-githubs-new-authentication-token-formats/)
- Edge Delta — [*What the Model Never Sees*](https://edgedelta.com/company/blog/what-the-model-never-sees)
- Grafana — [*PII and secrets redaction* (Agent Observability)](https://grafana.com/docs/grafana-cloud/observe-and-act/agent-observability/privacy-and-access/pii-and-secrets-redaction/)
- wuming — [GitHub repository](https://github.com/taoq-ai/wuming)

---

## Related reading

- **Previous:** [Benchmarking Our Go AI Agent Harness Against Goose, OpenHuman, OpenCode, and Mini-SWE-Agent (With Zero Config)](/blog/benchmarking-ai-agent-harnesses-zero-config-lessons-go/)
- **Heap profiling:** [Does a Smaller Go Binary Use Less Memory? Heap-Profiling a Long-Running Go Agent Server](/blog/go-heap-profiling-long-running-agent-server/)
- **Binary size:** [Why Was Our Stripped Go AI Agent Binary 129 MB? A Deep Dive into Go Linker Dead-Code Elimination](/blog/why-our-go-agent-binary-was-129mb-go-linker-dce/)

---

**Acknowledgments.** Built with the [StackGen Aiden team](/about/) — the engineers behind the agent runtime and platform this series describes.
