---
layout: post
title: "Why Was Our Stripped Go AI Agent Binary 129 MB? A Deep Dive into Go Linker Dead-Code Elimination, 342 SDK init() Blocks, and a 25 MB One-Import Fix"
date: 2026-12-03 22:30:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 90
mermaid: true
description: "Our Go AI agent binary was 129 MB even with -ldflags='-s -w', while our own code was only 2.8 MB. Follow the investigation—from a wrong hunch about chromedp (which we replaced with Chrome DevTools MCP --autoConnect anyway) into Go's cmd/link/internal/ld/deadcode.go, 342 generated init() blocks in openai/openai-go, and the surgical PR (sks/trpc-agent-go#58) that shaved 24.75 MB in a single import change."
image: /assets/images/diagrams/go-agents/go-agent-binary-size-linker-dce.svg
tags: [ai-agents, go, performance, open-source, trpc-agent-go, mcp]
permalink: /blog/why-our-go-agent-binary-was-129mb-go-linker-dce/
faqs:
  - question: "Why can a Go binary still be over 100 MB even when built with -ldflags='-s -w'?"
    answer: "-ldflags='-s -w' strips DWARF debug sections and the symbol table, which shrinks unstripped binaries by ~30%, but it cannot strip __gopclntab (Go's runtime PC-to-line and stack-unwinding table) or __go_type (reflection type descriptors). When dependencies link 174,000+ functions and mark thousands of generated API structs as UsedInIface, __gopclntab (47.9 MB) and __go_type (20.1 MB) grow just as fast as __text (47.6 MB)."
  - question: "How do generated SDK init() functions defeat Go linker dead-code elimination?"
    answer: "In Go, every func init() in an imported package is unconditionally reachable. In openai/openai-go (v3 and v4), 342+ generated init() functions call apijson.RegisterUnion and apijson.RegisterFieldValidator, which call reflect.TypeOf on union and parameter structs. Boxing those structs into any emits R_USEIFACE relocations, marking those types and their nested struct fields <UsedInIface>. Because encoding/json invokes MarshalJSON and UnmarshalJSON via interfaces (and packages like text/template or gorm set reflectSeen = true), cmd/link/internal/ld/deadcode.go is forced to retain MarshalJSON, UnmarshalJSON, and generic marshaler instantiations across thousands of unused API types."
  - question: "How do you check whether Go linker dead-code elimination is defeated in your binary?"
    answer: "Run go build -ldflags='-dumpdep' -o /dev/null . 2>&1 | grep -c ReflectMethod. Any count greater than zero means at least one reachable function invokes reflection method lookup (such as reflect.Value.MethodByName in text/template or gorm), setting reflectSeen = true in Go's linker so every exported method on every reachable <UsedInIface> type is kept in the final binary."
  - question: "Why did replacing built-in chromedp with Chrome DevTools MCP (--autoConnect) make sense even though chromedp was only 1 MB of binary size?"
    answer: "Because chromedp/cdproto splits its ~50 Chrome DevTools Protocol domains into separate Go subpackages, Go only compiled the domains we imported (~0.99 MB on disk). However, maintaining ~1,500 lines of custom headless-Chrome lifecycle code, DOM index injection, and context bridging still spawned an isolated browser without the user's cookies. Chrome 144+'s official Chrome DevTools MCP server (npx -y chrome-devtools-mcp@latest --autoConnect) attaches directly to your live signed-in Chrome session and active DevTools selections behind Chrome's native permission dialog—with zero Go binary or maintenance cost."
  - question: "How did PR sks/trpc-agent-go#58 cut 24.75 MB from the Genie binary without changing any public API?"
    answer: "The trpc-agent-go/model/openai/sdkv3/responses adapter imported the monolithic root github.com/openai/openai-go/v3 package in three files solely for openai.NewClient, openai.String/Bool/Int/Float helpers, and *openai.Error. Switching to responses.NewResponseService (with matching two-layer OPENAI_* environment option inheritance), packages/param.NewOpt, *responses.Error, and option.WithResponseBodyInto(&raw) severed the import edge to the root openai package and its live, realtime, conversations, and webhooks subpackages—dropping ~21,000 unused functions and shrinking Genie from 122 MB to 98 MB."
---

> **[updated 2026-Dec-06 — Measured the same way (`make build` on macOS, stripped, with `-trimpath`), Genie's binary is now **81M** (`85,366,386` bytes), down from the 98M this post ends at. One part of that we can name: monitor Python expressions now run on Starlark (`go.starlark.net`), so the `monty-go` + `wazero` WASM sandbox listed below (6.11 MB) is gone.]**

Right after we finished [benchmarking our Go AI agent harness out-of-the-box against Goose, OpenHuman, OpenCode, and Mini-SWE-Agent](/blog/benchmarking-ai-agent-harnesses-zero-config-lessons-go/), a single terminal command stopped us in our tracks:

```bash
$ du -ksh build/genie
129M	build/genie
```

**129 megabytes** (`135,284,706` bytes) for a single static Go CLI binary.

Our immediate reaction was the one every Go developer has first: *"Did somebody forget `-ldflags="-s -w"` in the Makefile?"*

We opened the `Makefile`. Nope—`-ldflags="-s -w"` was already right there on line 27. Without `-s -w`, the unstripped binary was **182 MB**. Even *stripped* of DWARF debug info and the symbol table, we were shipping 129 MB on disk—for an agent harness whose own `pkg/` source code compiled to **2.8 MB**.

What followed was a two-hour systems-engineering whodunit: a wrong first suspect (`chromedp`) that still led to a great architectural deletion, a trip straight into the Go 1.27 linker's dead-code eliminator (`cmd/link/internal/ld/deadcode.go`), an undocumented **15 MB `init()` trap** lurking inside `openai/openai-go`, and a surgical pull request ([`sks/trpc-agent-go#58`](https://github.com/sks/trpc-agent-go/pull/58)) that lopped **24.75 MB** off our binary in a single `go.mod` bump—bringing `build/genie` down from **129M to 98M (−30.5 MiB / −23.7%)**.

Here is the exact thought process, including the dead ends, the linker receipts, and the subtle auth-layering bugs we almost shipped along the way.

**Key takeaways**

- **`-ldflags="-s -w"` does not touch `__gopclntab` or `__go_type`.** In a 174,502-function Go binary, the unstrippable runtime PC/line table (`__gopclntab`, **47.9 MB**) and reflection type descriptors (`__go_type`, **20.1 MB**) take up more disk space than the machine code itself (`__text`, **47.6 MB**). Adding `-trimpath` to local builds immediately shaved **6.3 MB** (`129M` → `123M`) of file-path strings out of `__gopclntab`.
- **Measure before blaming your favorite suspect—then delete over-engineered glue anyway.** We assumed `chromedp` was huge because `cdproto.UnmarshalMessage` (104 KB) was the single largest function in `go tool nm`. Removing `pkg/browser` only saved **0.99 MB** (`123M` → `122M`), but replacing ~1,500 lines of custom headless-Chrome plumbing with [Chrome DevTools MCP `--autoConnect`](https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session) gave users live, signed-in browser debugging for zero binary weight.
- **Eager `func init()` + `reflect.TypeOf` in generated SDKs defeats Go linker dead-code elimination.** Across `openai/openai-go`, **342+ generated `func init()` blocks** call `apijson.RegisterUnion` and `apijson.RegisterFieldValidator`, marking thousands of unused structs `<UsedInIface>`. Because `encoding/json` calls `MarshalJSON`/`UnmarshalJSON` through interfaces (and `text/template` or `gorm` sets `reflectSeen = true`), Go's linker retains JSON marshalers and generic `param.MarshalObject` instantiations across the entire OpenAI API surface—making a **15-line `main.go` compile to 24.86 MB**.
- **One narrow subpackage import beat a monolithic root `Client` by 24.75 MB.** Our Responses adapter (`trpc-agent-go/model/openai/sdkv3/responses`) imported the root `github.com/openai/openai-go/v3` package in three files just for `openai.NewClient`, `openai.String/Bool/Int/Float`, and `*openai.Error`. Replacing it with `responses.NewResponseService` + `packages/param.NewOpt` in [`sks/trpc-agent-go#58`](https://github.com/sks/trpc-agent-go/pull/58) pruned `live`, `realtime`, `conversations`, `webhooks`, `beta`, `decisions`, and `finetuning` (~21,000 functions), dropping `build/genie` from **122M to 98M** in one shot.
{: .key-takeaways}

---

![Shrinking a Stripped Go AI Agent Binary from 129M to 98M: Mach-O Sections, Go Linker DCE, and sks/trpc-agent-go#58](/assets/images/diagrams/go-agents/go-agent-binary-size-linker-dce.svg)

---

## 1. Opening Up the 129 MB Mach-O Binary: Where Are the Bytes?

When `build/genie` is already stripped with `-s -w`, running `go tool nm build/genie` only prints 599 undefined dynamic library stubs (`_pthread_mutex_init`, `_write`, `CoreFoundation`). To see inside, you build a temporary unstripped copy for symbol attribution *and* inspect the stripped binary's Mach-O segments with `size -m`:

```bash
go build -o /tmp/genie_analyze .
size -m build/genie
```

The Mach-O segment report immediately explained why `-ldflags="-s -w"` hadn't saved us:

| Mach-O Section | On-Disk Size | Share | What Lives Here |
| :--- | ---: | ---: | :--- |
| `__TEXT.__gopclntab` | **47.87 MB** | **39.5%** | Runtime PC → function/file/line & stack-unwinding table (**cannot be stripped**) |
| `__TEXT.__text` | **47.56 MB** | **39.2%** | Compiled ARM64 machine instructions across **174,502 functions** |
| `__DATA_CONST.__go_type` | **20.14 MB** | **16.6%** | `runtime._type` reflection & interface dispatch descriptors |
| `__DATA.__noptrdata` + `__rodata` | **10.86 MB** | **5.7%** | Embedded WASM blobs, unicode/CJK tables, string literals |

> **Watch out for the `nm -size` BSS trap:** On our first pass with `go tool nm -size /tmp/genie_analyze`, `crypto/internal/fips140/drbg.memory` jumped to the top of the list at **33.5 MB**! Before panicking about Go's FIPS 140-3 module, we checked its symbol type: `B` (`__DATA.__noptrbss`, zero-filled virtual memory at runtime). It occupies **zero bytes on disk**. Always cross-check `nm` totals against `size -m`!

### Quick Win #1: `-trimpath` Was Missing from Local Builds (−6.3 MB)

Looking at `__gopclntab` (47.87 MB), we compared `goreleaser.yaml` against our local `Makefile`. Release builds passed `-trimpath`, while `make build` did not—meaning every single one of those 174,502 functions embedded full `/Users/.../pkg/mod/github.com/...` filesystem strings inside `__gopclntab`.

Adding `-trimpath` to `GO_BUILD_FLAGS` in the `Makefile` dropped `build/genie` from **`129M` (`135,284,706` B) to `123M` (`~129.0 MB`)** in ten seconds. Nice—but **123 MB** was still way too big.

---

## 2. Suspect #1: `chromedp` (Wrong About the Megabytes, Right About Deleting the Code)

When we sorted all 174,502 text symbols from largest to smallest, the #1 single largest function in the entire binary was:

```text
1022e90d0   104080 T github.com/chromedp/cdproto.UnmarshalMessage
102473320    94416 T github.com/tetratelabs/wazero/internal/engine/interpreter.(*callEngine).callNativeFunc
100d643b0    63584 T modernc.org/sqlite/lib._sqlite3VdbeExec
```

Seeing `chromedp/cdproto.UnmarshalMessage` at **104 KB** made us think: *"Wait—do we even need a built-in headless Chrome wrapper (`pkg/browser`) inside Genie anymore? End users can attach Chrome MCP! How much does deleting `chromedp` save?"*

We ripped out `pkg/browser`, deleted the per-turn `bridgeBrowserTab` context cloner, ran `go mod tidy` (dropping `chromedp`, `cdproto`, `sysutil`, and three `gobwas/ws` modules), rebuilt `build/genie`, and ran `du -ksh`:

```text
Before: 123M (128,998,xxx bytes)
After:  122M (128,008,834 bytes)  --> saved 0.99 MB
```

**Only 0.99 MB!** Why? Because `chromedp/cdproto` splits its ~50 Chrome DevTools Protocol domains (`bluetooth`, `webaudio`, `indexeddb`, `accessibility`, etc.) into separate Go packages, so Go's package import graph had already left the unused domains on the cutting-room floor; only the 990 symbols reachable from `dom`, `page`, `runtime`, and `cdproto.UnmarshalMessage` were ever linked.

### Why Deleting `pkg/browser` Was Still 100% the Right Move

Even though `chromedp` only cost 1 MB on disk, looking at what `pkg/browser` *did* at runtime made the decision obvious. Over months, we had accreted ~1,500 lines of bespoke browser glue:
- Custom JS injection that stamped `[data-ag-index="0"]` onto DOM nodes and drew red bounding boxes for vision models;
- A custom `bridgeBrowserTab` context wrapper just to keep OpenTelemetry spans and HITL thread IDs alive across `chromedp`'s allocator tree;
- Prompt instructions warning subagents *not* to call `browser_navigate` on static pages;
- An isolated headless Chrome profile that had **none of the user's SSO sessions or cookies**—so any internal dashboard immediately hit a login wall.

Meanwhile, the Chrome DevTools team shipped [live browser session debugging in Chrome DevTools MCP (`--autoConnect`)](https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session) in Chrome 144+. By enabling `chrome://inspect/#remote-debugging` once in Chrome and adding five lines to `.genie.toml`:

```toml
[[mcp.servers]]
name = "chrome-devtools"
transport = "stdio"
command = "npx"
args = ["-y", "chrome-devtools-mcp@latest", "--autoConnect"]
```

the agent connects directly to **your existing signed-in Chrome window**, inspects the exact element or failing network request you have selected in DevTools, and gates every session behind Chrome's native user-permission dialog. We purged every last trace of `browser_*` from our code, configs, tests, and system prompts—as if built-in browser tools had never existed—documented `--autoConnect` in GitHub Pages, and turned back to the real 122 MB mystery.

---

## 3. The Real Culprit: `openai/openai-go`, `<ReflectMethod>`, and 342 `func init()` Blocks

With `chromedp` acquitted, we wrote an `awk` reducer over `go tool nm -size` to sum actual linked symbol bytes (excluding `__gopclntab`, `__go_type`, and BSS) by module:

| Module / Package Group | Direct Code + Data | Function Count | Why It's Linked |
| :--- | ---: | ---: | :--- |
| **`github.com/openai/openai-go/v3`** | **10.92 MB** | **~30,800+** | OpenAI Responses adapter (`trpc-agent-go/model/openai/sdkv3`) |
| **`github.com/fugue-labs/monty-go` + `wazero`** | **6.11 MB** | ~2,100 | Embedded 5.04 MB WASM Python sandbox for monitor `language="python"` |
| **Genie's own code (`pkg/` + `cmd/`)** | **2.84 MB** | ~3,900 | Everything we actually wrote |
| **`trpc.group/trpc-go/trpc-agent-go`** | **3.09 MB** | ~5,400 | Core agent/graph/runner/memory framework |
| **`modernc.org/sqlite` + `gorm` + `jackc/pgx/v5`** | **4.42 MB** | ~7,400 | Pure-Go transpiled C SQLite + GORM + Postgres `pgtype` |
| **`github.com/anthropics/anthropic-sdk-go`** | **2.06 MB** | ~6,500 | Anthropic model provider |
| **`github.com/aws/aws-sdk-go-v2` + `smithy-go`** | **2.25 MB** | ~3,200 | Bedrock & AWS Secrets Manager |
| **`github.com/openai/openai-go` (`v1.12.0`)** | **1.88 MB** | ~5,700 | OpenAI Chat Completions & Embedder (**second copy of `openai-go`!**) |
| **Chat adapters (`whatsmeow`, `slack`, `discord`, `telegram`)** | **2.68 MB** | ~6,800 | Multi-channel messenger adapters |
| **`google.golang.org/genai` + `api` + `grpc` + `protobuf`** | **3.98 MB** | ~4,900 | Gemini, Vertex, Gmail, Drive, Calendar |

Wait a second. **Why was `github.com/openai/openai-go` (`v1` + `v3`) contributing 12.8 MB of direct code/generics, ~36,500 functions, and ~25–30 MB of total binary weight (once you include its share of `__gopclntab` and `__go_type`)—nearly 10× larger than all of Genie's own code?!**

And why were symbols like `github.com/openai/openai-go/v3/live`, `github.com/openai/openai-go/v3/realtime`, `betaagent.go`, `finetuningjob.go`, and `decision.go` inside our binary when Genie only used `/v1/responses`?!

### Clue #1: `openai/openai-go#609` and the Go Linker's `ReflectMethod` Switch

We searched the [`openai/openai-go`](https://github.com/openai/openai-go) issue tracker to see if anyone else had hit this and found a gem: **[`openai/openai-go#609`](https://github.com/openai/openai-go/issues/609)** (*"bug: embedded `reflect.Type` breaks Go linker dead-code elimination"*, fixed via [`openai/openai-go#610`](https://github.com/openai/openai-go/pull/610) in `v3.34.0`).

In `#609`, the author showed how Go's linker dead-code pass (`cmd/link/internal/ld/deadcode.go`) can be globally defeated if **any** reachable function is marked `<ReflectMethod>` (meaning it calls `reflect.Type.Method(int)`, `reflect.Value.Method(int)`, or `MethodByName` with a non-constant string). We ran the exact diagnostic command from `#609` on Genie:

```bash
$ go build -ldflags='-dumpdep' -o /dev/null . 2>&1 | grep -c ReflectMethod
123
```

**123 `<ReflectMethod>` symbols!** Dumping the unique culprits revealed two things:
1. Even though `openai-go/v3` (`v3.96.0`) had the `#610` fix, Genie *also* transitively pulled `openai-go v1.12.0` and `anthropic-sdk-go v1.37.0`—both of which still had the unfixed embedded `reflect.Type` in `decoderEntry` and `encoderEntry`.
2. More importantly, **almost every real-world Go server or CLI already sets `d.reflectSeen = true` in Go's linker!** Standard library `text/template` (`(*state).evalField`), `encoding/json/v2`, `gorm` (`ParseWithSpecialTableName`), and `expr-lang/expr` all call `MethodByName`, which legitimately triggers `<ReflectMethod>`.

### Clue #2: The Undocumented 15 MB `init()` Bug Still on `openai/openai-go` `main` (`v3` & `v4`)

Here is where the plot thickened. What if you write a brand-new **15-line `main.go`** using `openai-go/v3 v3.96.0` (which *has* PR `#610`), with **zero** protobuf, **zero** GORM, and **zero** `text/template`?

```go
package main

import (
	"context"
	"fmt"
	"github.com/openai/openai-go/v3"
)

func main() {
	c := openai.NewClient()
	_, err := c.Chat.Completions.New(context.Background(), openai.ChatCompletionNewParams{
		Model: openai.ChatModelGPT4o,
	})
	fmt.Println(err)
}
```

We compiled those 15 lines with `go build -trimpath -ldflags="-s -w"`:
- **Without `text/template`:** **`21.66 MB`** (`22,709,298` bytes)!
- **Add a 3-line `text/template` call (`reflectSeen = true`):** **`24.86 MB`** (`26,062,962` bytes)!

**25 megabytes for Hello World!** Why didn't Go's linker dead-code-eliminate the 99% of OpenAI's API that those 15 lines never touched?

We opened Go 1.27's linker source (`src/cmd/link/internal/ld/deadcode.go`) side-by-side with `openai/openai-go` (`v3.96.0` and `v4.1.0` on `main`) and traced every link in the chain:

```mermaid
flowchart TD
    A["Import github.com/openai/openai-go/v3\nclient.go embeds Live, Realtime, Responses,\nConversations, Webhooks + 20 root services"] --> B["Go runtime schedules 342+ generated func init() blocks\n(unconditionally reachable from runtime.main)"]
    B --> C["init() calls apijson.RegisterUnion[T] &\napijson.RegisterFieldValidator[T] -> reflect.TypeOf(...)"]
    C --> D["Compiler emits R_USEIFACE on type:T & type:*T\ndeadcode.go:253 propagates <UsedInIface>\nto every nested struct field type!"]
    D --> E["encoding/json puts MarshalJSON & UnmarshalJSON in d.ifaceMethod\n(and text/template or gorm sets d.reflectSeen = true)"]
    E --> F["deadcode.go:462 retains MarshalJSON, UnmarshalJSON,\nand generic param.MarshalObject[T, *shadow]\nacross ~3,000+ unused OpenAI structs (+15–25 MB!)"]
```

1. **Monolithic `Client` value struct (`client.go`):** `openai.Client` holds value fields for `live.LiveService`, `realtime.RealtimeService`, `responses.ResponseService`, `conversations.ConversationService`, `webhooks.WebhookService`, plus 20+ services in the root `openai` package (`Beta`, `Decisions`, `FineTuning`, `Graders`, `Containers`, `Skills`, `Videos`...). Importing the root `openai` package pulls all of those packages—and their `init()` functions—into the build.
2. **342+ generated `func init()` blocks:** Across `betaagent.go`, `decision.go`, `finetuningjob.go`, `live/`, `realtime/`, etc., generated files register unions and enum validators at startup:
   ```go
   func init() {
       apijson.RegisterUnion[AgentSessionInputParamUnion](
           "type",
           apijson.Discriminator[AgentSessionInputParamAgentSessionInputMessage]("..."),
           // ...
       )
   }
   ```
3. **`R_USEIFACE` cascade (`deadcode.go:206–260`):** `RegisterUnion`, `Discriminator`, and `RegisterFieldValidator` call `reflect.TypeOf(zero)` / `reflect.TypeOf((*T)(nil)).Elem()`. *(Even Go 1.22+'s `reflect.TypeFor[T]()` doesn't avoid this, because `internal/abi.TypeFor[T]()` is implemented as `(*PtrType)(unsafe.Pointer(TypeOf((*T)(nil)))).Elem`, which still boxes `(*T)(nil)` into `any`!)* Converting a type to `any` inside `init()` marks `type:T` and `type:*T`—and transitively **every child struct field** (`deadcode.go:253`)—as both **Reachable** and **`<UsedInIface>`**.
4. **Interface method retention (`deadcode.go:462`):** Look at the linker's method-retention loop:
   ```go
   for _, m := range d.markableMethods {
       if (d.reflectSeen && (m.isExported() || d.dynlink)) || d.ifaceMethod[m.m] || d.genericIfaceMethod[m.m.name] {
           d.markMethod(m)
       }
   }
   ```
   Even when `d.reflectSeen == false`, `encoding/json` calls `json.Marshaler.MarshalJSON()` and `json.Unmarshaler.UnmarshalJSON()`, placing both signatures in `d.ifaceMethod`! Every `<UsedInIface>` OpenAI struct implements `MarshalJSON()` (which instantiates generic `param.MarshalObject[T, *shadow]` → `param.MarshalWithExtras`, **3.6 MB** of generic code alone!) and `UnmarshalJSON()`. And once `d.reflectSeen == true`, *every* exported method (`URLQuery()`, `RawJSON()`, `ToParam()`, union helpers) is retained too.

To prove this wasn't speculation, we ran an experiment stripping those 342 generated `func init()` blocks from a local copy of `openai-go/v3` (simulating a generator change where `apijson` queries union/validator metadata lazily via methods on the target type only when `typeDecoder(t)` actually decodes `t`):

| Minimal 15-Line `Chat.Completions.New` Binary (`-trimpath -ldflags="-s -w"`) | Current `openai-go/v3` (342 `init()`s) | Lazy Metadata (0 `init()`s) | Saved |
| :--- | ---: | ---: | ---: |
| **With `text/template` (`reflectSeen = true`)** | `24.86 MB` | **`9.25 MB`** | **−15.61 MB (−62.8%)** |
| **Without `text/template` (`reflectSeen = false`)** | `21.66 MB` | **`7.56 MB`** | **−14.09 MB (−65.1%)** |

---

## 4. Turning Insight into a 24.75 MB Fix: [`sks/trpc-agent-go#58`](https://github.com/sks/trpc-agent-go/pull/58)

When we checked `openai/openai-go/CONTRIBUTING.md` to see if we could send them a PR directly, we found that `openai/openai-go` is generated by OpenAI's internal `Castiron` compiler and does not accept external PRs from non-collaborators (requesting issues with minimal reproducers instead).

**But then we looked one layer up—at our own agent framework.**

Why was Genie importing the root `github.com/openai/openai-go/v3` package at all? Genie's own `pkg/expert/modelprovider/openai_responses.go` only imported `github.com/openai/openai-go/v3/option`. The root import came from `trpc-agent-go/model/openai/sdkv3/responses`!

We grepped `model/openai/sdkv3/responses` for `openai.` and burst out laughing. Across the entire package, the monolithic root `github.com/openai/openai-go/v3` package was imported in just **three files** (`responses.go`, `mapping.go`, `tool_search.go`) for **four tiny things**:

1. `openai.Bool(x)`, `openai.Int(x)`, `openai.Float(x)`, `openai.String(x)`, `openai.Opt(x)` — one-line aliases for `param.NewOpt(x)` in `github.com/openai/openai-go/v3/packages/param`!
2. `var apiErr *openai.Error` — already re-exported in `responses/aliases.go` as `type Error = apierror.Error` (`*responses.Error`)!
3. `m.client.Execute(ctx, http.MethodPost, "responses", params, &raw, streamOpts...)` — used in `stream.go` to grab the raw `*http.Response` body for SSE decoding!
4. `openai.NewClient(clientOpts...)` — used instead of `responses.NewResponseService(...)`!

### Three Subtle Traps We Caught Before Shipping PR #58

Dropping `"github.com/openai/openai-go/v3"` sounded like a five-minute search-and-replace—until we read the internals of `openai.NewClient` and `responses.NewResponseService` line by line. Blindly swapping `openai.NewClient(opts...).Responses` for `responses.NewResponseService(opts...)` would have introduced **three nasty production bugs**:

1. **`NewResponseService` does NOT read `OPENAI_*` environment variables or set the default production URL!**
   Right in `responses/response.go`'s doc comment sits a warning that is easy to miss:
   > *"Note, unlike clients, this service does not read variables from the environment automatically."*
   Without `option.WithEnvironmentProduction()` (`https://api.openai.com/v1/`) and `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_ORG_ID` / `OPENAI_PROJECT_ID` / `OPENAI_CUSTOM_HEADERS`, any caller omitting explicit `WithBaseURL` or `WithAPIKey` would fail with an empty host!
2. **Two-layer credential inheritance (`ClearInheritedAuthentication`) and Azure/Bedrock `WithEnvironmentDefaultsDisabled`:**
   When a caller passes `azure.WithEndpoint(...)` or `bedrock.WithLoadDefaultConfig(...)` via `WithOpenAIOptions(...)` on a machine that *also* happens to have `OPENAI_API_KEY` exported in the shell, Bedrock's request finalizer **rejects the request** if `rc.APIKey != ""` (`"bedrock: provider authentication cannot be combined with an OpenAI API key"`).
   Inside `openai.NewClient`, two internal `requestconfig` mechanisms prevent that collision:
   - `azure` and `bedrock` wrap their options in `environmentDefaultsDisabledOption` so `NewClient` skips reading `OPENAI_*` env vars entirely;
   - `DefaultClientOptions()` wraps ambient `OPENAI_*` env vars in an inner `InheritedOptions` (`optionLayer`) slice so `option.WithWorkloadIdentity` or `azure.WithAPIKey` in the outer layer can call `ClearInheritedAuthentication()` without clearing same-layer conflicts!
   Because `responses.NewResponseService(defaults...).Options` *already* wraps its input in `requestconfig.InheritedOptions`, we preserved the exact two-layer hierarchy cleanly without touching `internal/requestconfig`:
   ```go
   inheritedDefaults := responses.NewResponseService(defaults...).Options
   return responses.NewResponseService(append(inheritedDefaults, opts...)...)
   ```
   *(Bonus catch during testing: our first test passed `azure.WithEndpoint` directly, which silently dragged `Azure/azure-sdk-for-go/sdk/azcore` into `go.mod`—the exact trap from `openai-go#873`! Switching to `-mod=readonly` and testing the slice marker directly kept `go.mod` 100% untouched with 100% statement coverage.)*
3. **Zero-copy raw `*http.Response` streaming via `option.WithResponseBodyInto(&raw)`:**
   In `stream.go`, `m.client.Execute(..., &raw, streamOpts...)` was originally used to obtain an unclosed `*http.Response` for `ssestream.NewDecoder(raw)`. Reading `internal/requestconfig/requestconfig.go:733–784` showed that passing `option.WithResponseBodyInto(&raw)` (`**http.Response`) to `m.service.New(ctx, params, streamOpts...)` hits the exact same `intoCustomResponseBody` fast path (preserving `bodyWithTimeout` without buffering or closing the stream) while applying `/v1/responses`'s stricter bearer-auth security policy.

Finally, we added a 15-line `go list -mod=readonly -deps .` unit test in `responses_test.go` asserting that `github.com/openai/openai-go/v3`, `live`, `realtime`, `conversations`, and `webhooks` are **never** in the transitive dependency closure of `model/openai/sdkv3/responses`.

### The Payoff When [`sks/trpc-agent-go#58`](https://github.com/sks/trpc-agent-go/pull/58) Merged (`da74175`)

We merged [`sks/trpc-agent-go#58`](https://github.com/sks/trpc-agent-go/pull/58) (`da74175`), updated the `replace` pins in Genie's `go.mod`, ran `make only-build`, and checked `du -ksh build/genie`:

| Step | `du -ksh build/genie` | Exact Bytes | Step Delta |
| :--- | ---: | ---: | ---: |
| **1. Baseline (`-ldflags="-s -w"`)** | **129M** | `135,284,706` | — |
| **2. Add `-trimpath` to `Makefile`** | **123M** | `~128,998,000` | `−6.29 MB` |
| **3. Remove `chromedp` (`pkg/browser`) → Chrome MCP** | **122M** | `128,008,834` | `−0.99 MB` |
| **4. Bump `sks/trpc-agent-go#58` (`da74175`)** | **98M** | **`103,261,666`** | **`−24.75 MB`** |
| **Total Reduction** | **129M → 98M** | **`−32,023,040` B** | **−30.54 MiB (−23.7%)** |

Look at where those **24.75 MB** disappeared from in `size -m build/genie`:
- **`__TEXT.__gopclntab`:** `47.87 MB` → **`37.26 MB`** (**−10.61 MB**)
- **`__TEXT.__text`:** `47.56 MB` → **`38.84 MB`** (**−8.72 MB**)
- **`__DATA_CONST.__go_type`:** `20.14 MB` → **`14.34 MB`** (**−5.80 MB**)

---

## 5. A 5-Minute Playbook for Auditing Any Bloated Go Binary

Next time a stripped Go binary surprises you on `du -ksh`, run these four commands before guessing:

```bash
# 1. Always build with -trimpath and -ldflags="-s -w"
go build -trimpath -ldflags="-s -w" -o build/app .

# 2. Check true on-disk section sizes (ignore zero-fill __bss / __noptrbss!)
size -m build/app    # macOS (use `size -A build/app` or `readelf -SW` on Linux)

# 3. Check whether Go linker dead-code elimination is defeated by reflection
go build -ldflags='-dumpdep' -o /dev/null . 2>&1 | grep -c ReflectMethod
# To list the exact functions setting reflectSeen = true:
go build -ldflags='-dumpdep' -o /dev/null . 2>&1 | grep -oE '[^ ]+ <ReflectMethod>' | sort -u

# 4. Build an unstripped temp binary and rank symbol bytes (excluding BSS & pclntab)
go build -o /tmp/app_syms .
go tool nm -size /tmp/app_syms | awk '$3 != "U" && $3 != "B" && $3 != "b" { print $2, $4 }' | sort -rn | head -40
```

And if you are wrapping a large OpenAPI-generated Go SDK (`openai-go`, `anthropic-sdk-go`, `google.golang.org/api`, `aws-sdk-go-v2`), **check your import paths with `go list -deps`**: importing a single subpackage (`openai-go/v3/responses`) instead of a monolithic root `Client` can be the difference between a 98 MB binary and a 123 MB one.

---

## Related reading

- **Next post (`#98`):** [Does a Smaller Go Binary Use Less Memory? Heap-Profiling a Long-Running Go Agent Server](/blog/go-heap-profiling-long-running-agent-server/)
- **Previous post (`#96`):** [What Happened When We Benchmarked Our Go AI Agent Harness Against Goose, OpenHuman, OpenCode, and Mini-SWE-Agent (With Zero Config)](/blog/benchmarking-ai-agent-harnesses-zero-config-lessons-go/)
- **Plan Mode & Context Forking (`#95`):** [Engineering Plan Mode and Prefix-Cached Fork Subagents in Go: Deterministic `PlanModeGuard`, Byte-Identical `ContextFork`, and Prompt-Injection Sanitization](/blog/plan-mode-guard-context-fork-subagents-go/)
- **Why Single-Agent First (`#94`):** [Why Coding Harnesses Stopped Building "Multi-Agent by Default": The 15× Token Tax, Flappy Bird Write Collisions, and `Reason → Probe → Delegate`](/blog/why-coding-agents-stopped-multi-agent-by-default/)
- **Go vs. Python for Agent Runtimes:** [Go vs Python for AI Agents: Concurrency, Deployment & Tools](/blog/why-go/)

---

**Acknowledgments.** Built with the [StackGen Aiden team](/about/) — the engineers behind the agent runtime and platform this series describes.
