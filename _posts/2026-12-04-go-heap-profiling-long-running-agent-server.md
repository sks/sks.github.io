---
layout: post
title: "Does a Smaller Go Binary Use Less Memory? Heap-Profiling a Long-Running Go Agent Server (and Cutting Per-Turn Allocations 72%)"
date: 2026-12-04 10:30:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 98
description: "After shrinking our Go AI agent binary, we asked whether binary size matters at runtime. It mostly doesn't. Heap profiling a long conversation instead found three O(history) patterns that made every streamed token more expensive the longer a chat ran. Here are the exact pprof, benchmark, and OS commands we used, so you can repeat the process on your own Go service."
image: /assets/images/diagrams/go-agents/go-heap-profiling-before-after.svg
tags: [go, performance, profiling, ai-agents, open-source]
permalink: /blog/go-heap-profiling-long-running-agent-server/
faqs:
  - question: "Does a smaller Go binary use less memory at runtime?"
    answer: "Barely. The operating system memory-maps the executable and only loads the pages that code actually touches, and those code pages are clean and shared, so the OS can drop them under pressure. In our idle server, about half of the 64 MiB resident set size (RSS) was clean executable pages. The number that matters is the private, dirty memory (macOS calls it physical footprint), which is dominated by the Go heap, GC metadata and runtime type data, not by binary size."
  - question: "What is the difference between inuse_space and alloc_space in a Go heap profile?"
    answer: "inuse_space shows memory that is still live at the moment the profile is taken. It is the view for finding leaks. alloc_space shows every byte allocated since the program started, including memory that has already been garbage-collected. It is the view for finding churn. Churn costs CPU in the garbage collector and pushes the heap goal (and therefore RSS) up even when nothing leaks."
  - question: "How do I compare two Go heap profiles to see what one workload allocated?"
    answer: "Capture /debug/pprof/allocs before and after the workload, then run go tool pprof -sample_index=alloc_space -base before.pb.gz binary after.pb.gz. The -base flag subtracts the first profile, so the output shows only what the workload itself allocated. Add -top -cum to rank by cumulative cost, or -peek 'FuncName' to see who calls a hot function and what it calls."
  - question: "Why did per-turn cost grow as a conversation got longer?"
    answer: "Three code paths ran on every appended event, including every streamed token, and each one touched the whole conversation history: one re-read and re-decoded every stored event to check whether any had been compacted, one copied the entire event slice just to count characters, and one rebuilt static tool objects with reflection-generated JSON schemas. Each is O(history) per event, so a conversation's total cost grows quadratically. Short test sessions never show this."
  - question: "How do you prove a Go performance fix actually worked?"
    answer: "Write a testing.B benchmark that exercises the hot path at several input sizes (we used 50, 200 and 800 events of history), run it with -benchmem and -count=8 on the old code (a git worktree of the previous commit) and the new code, and compare medians with benchstat. Then re-run the end-to-end load test, because micro-benchmarks can hide or reveal costs the full system does not."
---

In the [previous post](/blog/why-our-go-agent-binary-was-129mb-go-linker-dce/) we cut our Go AI agent binary from 129 MB to under 80 MB. The obvious follow-up question:

> *Is there any point in shrinking the binary for **runtime**? Does a smaller binary use less memory or run faster?*

The short answer is **mostly no**, and finding out why led to a much more useful result. Once we stopped looking at the binary and profiled the heap during a **long conversation**, we found three patterns where every streamed token cost more the longer the chat had been running. Fixing them cut memory allocated per chat turn by **72%**, CPU by **58%**, and the cost of appending one streamed chunk to an 800-event conversation from **6.6 MB to 29 KB**.

This post walks through the whole process: the questions, the commands, the wrong turns, and the fixes. It's written so you can repeat it on any long-running Go service.

**Key takeaways**

- **Binary size barely affects runtime memory.** Executables are memory-mapped and loaded lazily. About half of our idle server's RSS was *clean, shared code pages* the OS can drop at any time. Look at private, dirty memory (the "physical footprint") instead.
- **Idle numbers lie; profile real work.** Our idle server was lean (32 MiB footprint, 10 ms of `init()`, about 120 ms to start). The cost only showed up when we pushed 180 chat turns through it.
- **`alloc_space` finds churn; `inuse_space` finds leaks.** The live heap stayed flat at about 9 MB (no leak), but each turn *allocated* 7.6 MB. That churn drove GC CPU and footprint growth.
- **Watch for O(history) work in per-event code paths.** Anything that runs on every streamed token and touches the whole conversation turns a long chat into quadratic work. Short test sessions hide it completely.
- **Prove it with a benchmark at several sizes.** A `testing.B` benchmark at 50, 200 and 800 events showed the growth clearly, and it also caught two leftover copies the end-to-end profile had hidden.
{: .key-takeaways}

---

![Per-chat-turn cost before vs. after: memory allocated -72%, allocations -63%, CPU -58%, server overhead -18%](/assets/images/diagrams/go-agents/go-heap-profiling-before-after.svg)

---

## 1. Does a smaller binary use less memory?

Start with the cheapest measurements. None of these need any code changes.

**How much work happens before `main()`?** The Go runtime can trace every package `init()`:

```bash
GODEBUG=inittrace=1 ./myserver --help 2>&1 >/dev/null \
  | awk '/^init/ {ms+=$5; bytes+=$8} END {printf "init: %.1f ms, %.1f MB\n", ms, bytes/1e6}'
```

For us that was **10.5 ms and 8.8 MB** across every dependency, so a bigger binary doesn't mean slow startup. (The same trace showed which packages are worst: one JSON-schema library compiled its meta-schema at init for 2.8 ms.)

**How much memory does the process really use?** This is where binary size *seems* to matter, until you split the number up:

```bash
# macOS: peak RSS of a short command
/usr/bin/time -l ./myserver --help 2>&1 >/dev/null | grep 'maximum resident'

# macOS: what the memory actually is (look for "Physical footprint")
vmmap --summary "$PID" | grep -E 'Physical footprint|__TEXT|__DATA_CONST|MALLOC'

# Linux equivalent: anonymous (private) vs file-backed (code) resident memory
grep -E 'VmRSS|RssAnon|RssFile' /proc/"$PID"/status
```

And ask the Go runtime what *it* holds. If you expose [`net/http/pprof`](https://pkg.go.dev/net/http/pprof), `?debug=1` on the heap endpoint prints [`runtime.MemStats`](https://pkg.go.dev/runtime#MemStats) as comments:

```bash
curl -s 'localhost:6060/debug/pprof/heap?debug=1' \
  | grep -E '^# (HeapAlloc|HeapInuse|HeapSys|Stack|GCSys|OtherSys|Sys|NumGC) '
```

Put together, our idle server looked like this:

![What an idle Go server's 64 MiB RSS is made of: about 32 MiB private (heap, type data, GC metadata, stacks) and about 32 MiB clean, shared executable pages](/assets/images/diagrams/go-agents/go-heap-profiling-footprint-anatomy.svg)

RSS was **64 MiB**, but about **32 MiB of that was clean executable pages**: file-backed, shared, and droppable by the OS. The **physical footprint** (private, dirty memory: what really counts against your RAM and your container limit) was **32 MiB**, and the Go runtime accounted for most of it: about 11.5 MiB of heap, 4 MiB of GC metadata, and stacks.

So shrinking the binary by a few megabytes saves disk and download time, but **almost no RAM**, because unused code was never paged in to begin with. If runtime cost is the goal, look at the heap.

> **Rule of thumb:** binary size matters for *distribution* (downloads, container image pulls, cold starts on fresh nodes, tiny devices with slow storage). Heap behavior matters for *runtime*.

---

## 2. Build a repeatable profiling harness

An idle server tells you little. To see real costs you need to drive real work through it, repeatably, without paying for (or waiting on) an LLM. We used three small pieces.

### 2a. pprof, compiled in only when you ask for it

You don't want a profiling endpoint in production builds by accident. A [build tag](https://pkg.go.dev/cmd/go#hdr-Build_constraints) keeps it opt-in:

```go
//go:build pprof

package main

import (
	"net/http"
	_ "net/http/pprof" // registers /debug/pprof/* on the default mux
)

func init() {
	// Loopback only: never expose pprof on a public interface.
	go func() { _ = http.ListenAndServe("127.0.0.1:6060", nil) }()
}
```

```bash
go build -tags pprof -o /tmp/server-prof .
```

### 2b. A stub model server

An agent server spends most of its wall time waiting on the model, and that hides your own overhead. A tiny OpenAI-compatible stub that answers instantly makes the server's *own* cost the only thing left to measure. It's also free and deterministic. Point the server's model base URL at it:

```python
# stub.py: minimal OpenAI-compatible /v1/chat/completions (streaming + non-streaming)
import json, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        words = "Hello from the stub. The answer is 42.".split()
        if not req.get("stream"):
            body = json.dumps({"id": "c1", "object": "chat.completion", "created": int(time.time()),
                               "model": req.get("model"), "choices": [{"index": 0, "finish_reason": "stop",
                               "message": {"role": "assistant", "content": " ".join(words)}}]}).encode()
            self.send_response(200); self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body); return
        self.send_response(200); self.send_header("Content-Type", "text/event-stream")
        self.send_header("Transfer-Encoding", "chunked"); self.end_headers()
        def send(obj):
            data = ("data: " + (obj if isinstance(obj, str) else json.dumps(obj)) + "\n\n").encode()
            self.wfile.write(b"%x\r\n" % len(data) + data + b"\r\n")
        base = {"id": "c1", "object": "chat.completion.chunk", "created": int(time.time()), "model": req.get("model")}
        for w in words:
            send(dict(base, choices=[{"index": 0, "delta": {"content": w + " "}, "finish_reason": None}]))
        send(dict(base, choices=[{"index": 0, "delta": {}, "finish_reason": "stop"}]))
        send("[DONE]"); self.wfile.write(b"0\r\n\r\n")

ThreadingHTTPServer(("127.0.0.1", 18080), H).serve_forever()
```

### 2c. A load script with snapshots

Send many chat turns, and snapshot the runtime before and after. Concurrency is kept modest (6 at a time) because the goal is *cost per turn*, not maximum throughput:

```bash
P=localhost:6060/debug/pprof
curl -s -o allocs-before.pb.gz "$P/allocs"
curl -s -o cpu.pb.gz "$P/profile?seconds=20" &      # CPU profile while the load runs

for i in $(seq 1 60); do
  ./send-turn.sh "turn $i" > /dev/null &             # one chat request; stream to /dev/null
  (( i % 6 == 0 )) && wait
done; wait

curl -s -o allocs-after.pb.gz "$P/allocs"
curl -s "$P/goroutine?debug=1" | head -1              # goroutine count: did anything leak?
curl -s "$P/heap?gc=1&debug=1" | grep '^# HeapAlloc'  # live heap after a forced GC
```

---

## 3. Reading the heap: what we learned

### The live heap was fine

After 180 turns, the live heap after a forced GC was still about **9 MB**, and the goroutine count had settled at 27 (worker pools warming up, then flat). **No leak.** If we had only looked at `inuse_space`, we would have stopped here.

### Churn was not

`TotalAlloc` (from `MemStats`) told a different story: **7.6 MB allocated per chat turn**, about 36,000 allocations per turn. Every one of those bytes has to be found and freed by the garbage collector, and the heap goal scales with how fast you allocate, so churn also pushed the physical footprint up from 34 MiB to 56 MiB over the run.

To see *who* allocates, diff two `allocs` profiles. The `-base` flag subtracts the "before" snapshot, so you see only what the workload did:

```bash
go tool pprof -sample_index=alloc_space -base allocs-before.pb.gz \
  /tmp/server-prof allocs-after.pb.gz
(pprof) top -cum 40        # rank by cumulative bytes, including callees
(pprof) peek 'ListTools'     # who calls this, and what does it call?
(pprof) list 'AppendEvent'   # line-by-line attribution inside one function
```

Or open the same diff as an interactive flame graph:

```bash
go tool pprof -http=:8080 -sample_index=alloc_space -base allocs-before.pb.gz /tmp/server-prof allocs-after.pb.gz
```

A few habits that made the output readable:

- **Use `-top -cum`, not just `-top`.** Flat numbers point at `runtime.mallocgc` and `encoding/json`. Cumulative numbers point at *your* function that called them.
- **Filter out the noise.** Pipe through `grep -v 'runtime\.'` to see the application frames.
- **Check CPU too, briefly.** Our CPU profile showed about **10 ms per turn**, mostly SQLite writes. CPU was not the problem, so we didn't chase it.

### The surprise: everything lived in one conversation

Our first look at the profile pointed at three functions. The second look explained *why* they were growing: the server keeps **one long-lived conversation per user**, not one per browser tab, so all 180 test turns had gone into **one conversation of 362 events**. That's exactly how real users behave with a personal assistant.

And it turned every "per event" cost into a "per event × history length" cost.

---

## 4. The three problems (and the patterns behind them)

Each problem is a common Go pattern that's harmless for small inputs and expensive in a long-running process. I'll describe them generically so you can spot them in your own code.

### Problem 1: Re-checking the entire history on every event

**What the profile showed.** About **37% of all allocated bytes** came from the code that persists conversation events, and specifically from a step that runs *before* the "is this event worth saving?" check. So it ran on every streamed token.

**The pattern.** A context-compaction feature can shorten old events in memory (for example, replacing a huge tool output with a stub). To keep the database in sync, every append did this:

1. deep-copy every event in the conversation,
2. JSON-decode every queued, unflushed row,
3. **`SELECT` every stored row for the conversation and JSON-decode each one**,
4. compare lengths and rewrite any row that got shorter.

Compaction almost never changes anything, but steps 1–3 ran every time: O(history) work, a database scan, and thousands of allocations per streamed token.

**The fix: keep the answer you need, then only do work when it says so.** The store already kept an in-memory mirror of every persisted event (deep-copied, so it never shares memory with the live conversation). Its lengths *are* the durable lengths. So we extracted the question into a tiny value type with one rule:

```go
// durableEventLengths is the content length of each persisted event, by ID.
// It owns one rule: a live event needs a durable rewrite only if compaction
// made it shorter than what was persisted.
type durableEventLengths map[string]int

func (d durableEventLengths) isCompacted(live Event) bool {
	n, ok := d[live.ID]
	return ok && contentLen(live) < n
}
```

The append path now builds that small index, scans the live events, and returns **nothing** (no copies, no decoding, no `SELECT`) unless something actually shrank. The expensive rewrite still exists, but it only runs when it has work to do.

> **Pattern to look for:** "detect changes by re-reading everything." If you already have the previous state in memory, compare against that, and keep the comparison rule in one named, testable place.

### Problem 2: Copying the whole conversation to count its characters

**What the profile showed.** After fixing Problem 1, a function from the agent framework's session type became the top allocator: **90 MB over 120 turns**, from one line that returns "the visible events".

**The pattern.** To decide whether the conversation is close to the model's context window, the code estimated token usage by summing message lengths. It got the events through an accessor that *returns a copy* of the event slice (so it can filter out hidden events safely). Each event is a large struct, the accessor ran one to four times per append, and two other per-append checks used the same accessor too.

**The fix: read in place when you can; copy only when you must.** Hidden ("masked") events only exist under context pressure, so in the common case there's nothing to filter. One small helper hands a **read-only view** to a callback while holding a read lock (see [`sync.RWMutex`](https://pkg.go.dev/sync#RWMutex)), and falls back to the copying accessor only when there's something to hide:

```go
// readVisible calls read with the visible events. read must not modify or
// keep the slice, and must not call methods that take the same lock.
func readVisible(s *Session, read func(visible []Event)) {
	if s.HiddenCount() > 0 {
		read(s.VisibleEventsCopy()) // rare: filter into a fresh slice
		return
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	read(s.Events) // common: zero copies
}
```

All three call sites (the usage estimate and two cleanup checks) now share it. In the benchmark below, this took the per-append cost of the compaction pass from **40–600 KB, growing with history, to a constant 264 bytes**.

> **Pattern to look for:** accessors that return copies (`GetAll()`, `Snapshot()`, `Visible()`) called in hot loops just to *read*. A callback-based read view keeps the safety and drops the copy.

### Problem 3: Rebuilding things that never change

**What the profile showed.** About **12%** of bytes came from listing the available tools, done once per turn to count them for a routing decision. Underneath that, the profile was full of `GenerateJSONSchema`, `buildStructSchema` and even `crypto/tls.(*Config).Clone`.

**The pattern.** The tool registry asks every provider for its tools on each call, on purpose, so that *dynamic* sources (plugins, remote tool servers) show up without a restart. But most providers are *static*: a date/time tool, a JSON tool, a regex tool. Their "get tools" method rebuilt the tool objects every time, which meant generating JSON schemas by reflection and, in one case, building a fresh HTTP client.

**The fix: build static things once, keep dynamic things live.** One named constructor makes the intent obvious where providers are registered:

```go
// NewStaticTools builds a provider's tools once. Use it only for providers
// whose tool list cannot change after construction.
func NewStaticTools(ctx context.Context, p ToolProvider) Tools {
	return Tools(p.GetTools(ctx))
}
```

We checked each provider before wrapping it: that its "get tools" ignored the request context, and that its tools didn't keep per-call state. Two stayed live: one checks whether a system binary is installed (so it can appear after an install), and one gets a dispatcher wired in after startup.

> **Pattern to look for:** `NewX()` calls inside a method that's called per request, where `X` depends only on configuration. Reflection-heavy constructors (schemas, validators, templates, regexes) are the usual suspects.

---

## 5. Proving it: benchmarks at several sizes

A profile tells you where time went *in one run*. A benchmark tells you whether the fix holds, and how cost **scales**. The key is to measure at several input sizes. One size can't show you O(n).

We wrote three standard Go benchmarks ([`testing.B`](https://pkg.go.dev/testing#hdr-Benchmarks), using the [`b.Loop`](https://go.dev/blog/testing-b-loop) style from Go 1.24+):

```go
func BenchmarkAppendStreamedChunk(b *testing.B) {
	for _, history := range []int{50, 200, 800} {
		b.Run(fmt.Sprintf("history=%d", history), func(b *testing.B) {
			store, conv := newConversation(b, history) // pre-fill N events
			chunk := partialChunk()                    // one streamed token

			b.ReportAllocs()
			for b.Loop() {
				if err := store.Append(b.Context(), conv, chunk); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}
```

To compare **before vs. after** with identical benchmark code, check out the previous commit in a separate [`git worktree`](https://git-scm.com/docs/git-worktree), copy the benchmark file in, and run both sides the same way:

```bash
git worktree add /tmp/before HEAD~1
cp store_bench_test.go /tmp/before/store/

(cd /tmp/before && go test ./store -run '^$' -bench AppendStreamedChunk -benchmem -count=8) > old.txt
go test ./store -run '^$' -bench AppendStreamedChunk -benchmem -count=8 > new.txt

go run golang.org/x/perf/cmd/benchstat@latest old.txt new.txt
```

`-run '^$'` skips the regular tests, `-benchmem` adds bytes and allocations per operation, and `-count=8` gives [`benchstat`](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat) enough samples to report medians and confidence intervals.

![Memory allocated per streamed token vs. conversation length: before grows from 260 KiB to 6,762 KiB; after stays between 2 and 29 KiB](/assets/images/diagrams/go-agents/go-heap-profiling-history-scaling.svg)

Medians of 8 runs each:

| Benchmark | History | Time / op | Memory / op | Allocs / op |
| :--- | ---: | ---: | ---: | ---: |
| Append one streamed chunk (store + compaction) | 50 | 389 µs → **4.5 µs** | 260 KiB → **2.1 KiB** | 696 → **11** |
| | 200 | 1.71 ms → **17.9 µs** | 1.2 MiB → **6.7 KiB** | 4,998 → **11** |
| | 800 | 7.52 ms → **115 µs** | 6.6 MiB → **29 KiB** | 26,138 → **38** |
| Compaction pass only (in-memory) | 50 | 8.3 µs → **1.9 µs** | 40 KiB → **264 B** | 10 → **7** |
| | 800 | 89 µs → **26 µs** | 600 KiB → **264 B** | 10 → **7** |
| List tools (8 static providers) | n/a | 27.5 µs → **1.1 µs** | 45 KiB → **2.1 KiB** | 465 → **18** |

Two things are worth pointing out:

- **The "before" column grows with history; the "after" column barely does.** That's the O(history) pattern going away, not just a constant-factor speedup.
- **The benchmark found work the profile missed.** Our first version of the fix only covered the usage estimate. The 800-event benchmark still showed 440 KB per chunk, and `go test -bench … -memprofile mem.out` pointed straight at the two other copying call sites. Small, focused benchmarks are a great profiling target.

Finally, we re-ran the **end-to-end** load (180 turns, one conversation) on old and new binaries:

| Per chat turn (180 turns) | Before | After | Change |
| :--- | ---: | ---: | ---: |
| Memory allocated | 7.63 MB | 2.11 MB | **−72%** |
| Allocations | 36,721 | 13,516 | **−63%** |
| CPU time (all 180 turns) | 3.98 s | 1.69 s | **−58%** |
| Server overhead, late in the conversation | ~58 ms | ~47 ms | **−18%** |
| Live heap after GC | 11.8 MB | 12.0 MB | same (no leak either way) |

The end-to-end gains are smaller than the micro-benchmarks because a real turn also does work these fixes don't touch (HTTP, JSON streaming, SQLite writes). The micro-benchmarks show the trend that matters most: **the longer a conversation runs, the bigger the difference**, because the old cost kept growing and the new one doesn't.

---

## 6. What we did *not* need

- **GC tuning.** [`GOGC`](https://pkg.go.dev/runtime/debug#SetGCPercent) and [`GOMEMLIMIT`](https://go.dev/doc/gc-guide#Memory_limit) are powerful, but they trade CPU for memory. Cutting allocations improves both, so fix churn first and tune after. (Do read the [GC guide](https://go.dev/doc/gc-guide); it's excellent.)
- **Startup optimizations.** 10 ms of `init()` and about 120 ms to a healthy server weren't worth touching.
- **Goroutine leak hunting.** The goroutine count stayed flat after warm-up. A one-line check (`/debug/pprof/goroutine?debug=1 | head -1`) before and after a load run is enough to rule this out.

---

## 7. A checklist you can reuse

1. **Split the memory number first.** RSS vs. private footprint (`vmmap --summary` on macOS, `RssAnon` vs `RssFile` in `/proc/PID/status` on Linux). Don't optimize clean code pages.
2. **Measure startup separately.** `GODEBUG=inittrace=1`.
3. **Add pprof behind a build tag**, loopback only.
4. **Drive realistic, *long* workloads** with a stub for slow external dependencies. Make sure state accumulates the way it does in production (one long session, not 180 fresh ones).
5. **Diff `allocs` profiles with `-base`**, then read `top -cum`, `peek` and `list`.
6. **Check the live heap after `?gc=1` and the goroutine count**, to tell leaks apart from churn.
7. **Look for O(history) work on per-event paths**: full scans, copies, re-decoding, rebuilding static objects.
8. **Benchmark at 3+ input sizes**, before vs. after with `git worktree` and `benchstat`, and re-run the end-to-end load.

---

## Further reading

**Official Go documentation**

- [Diagnostics](https://go.dev/doc/diagnostics): profiling, tracing and debugging tools in one place
- [Profiling Go Programs](https://go.dev/blog/pprof): the classic Go blog walkthrough
- [A Guide to the Go Garbage Collector](https://go.dev/doc/gc-guide): how heap goals, `GOGC` and memory limits work
- [`net/http/pprof`](https://pkg.go.dev/net/http/pprof), [`runtime/pprof`](https://pkg.go.dev/runtime/pprof), [`runtime.MemStats`](https://pkg.go.dev/runtime#MemStats), [runtime environment variables (`GODEBUG`)](https://pkg.go.dev/runtime#hdr-Environment_Variables)
- [Benchmarks in `testing`](https://pkg.go.dev/testing#hdr-Benchmarks), [`testing.B.Loop`](https://pkg.go.dev/testing#B.Loop) and its [launch post](https://go.dev/blog/testing-b-loop), [`benchstat`](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat)
- [Profile-guided optimization](https://go.dev/blog/pgo): the next step once your profiles are trustworthy

**Community classics**

- [pprof documentation](https://github.com/google/pprof/blob/main/doc/README.md): every flag and view explained
- Julia Evans, [Profiling Go programs with pprof](https://jvns.ca/blog/2017/09/24/profiling-go-with-pprof/)
- Dave Cheney, [High Performance Go Workshop](https://dave.cheney.net/high-performance-go-workshop/dotgo-paris.html)
- Segment, [Allocation Efficiency in High-Performance Go Services](https://segment.com/blog/allocation-efficiency-in-high-performance-go-services/)
- Brendan Gregg, [Flame Graphs](https://www.brendangregg.com/flamegraphs.html)

**OS memory accounting**

- Apple, [Gathering information about memory use](https://developer.apple.com/documentation/xcode/gathering-information-about-memory-use) (physical footprint, `vmmap`)
- Linux, [`proc_pid_status(5)`](https://man7.org/linux/man-pages/man5/proc_pid_status.5.html) (`VmRSS`, `RssAnon`, `RssFile`)

---

## Related reading

- **Previous post (`#97`):** [Why Was Our Stripped Go AI Agent Binary 129 MB? A Deep Dive into Go Linker Dead-Code Elimination](/blog/why-our-go-agent-binary-was-129mb-go-linker-dce/)
- **Benchmarking (`#96`):** [What Happened When We Benchmarked Our Go AI Agent Harness Against Goose, OpenHuman, OpenCode, and Mini-SWE-Agent (With Zero Config)](/blog/benchmarking-ai-agent-harnesses-zero-config-lessons-go/)
- **Go vs. Python for Agent Runtimes:** [Go vs Python for AI Agents: Concurrency, Deployment & Tools](/blog/why-go/)

---

**Acknowledgments.** Built with the [StackGen Aiden team](/about/) — the engineers behind the agent runtime and platform this series describes.
