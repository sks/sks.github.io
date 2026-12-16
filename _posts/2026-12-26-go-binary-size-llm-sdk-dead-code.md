---
layout: post
published: false  # draft: remove this line to publish
title: "Why Your Go Binary Grew 40% When You Added an LLM SDK"
date: 2026-12-26 09:00:00 -0800
description: "openai-go and anthropic-sdk-go NewClient builds every API service, and one reflect.MethodByName call turns off Go's method dead-code elimination. How to find it and win back 20 MB."
tags: [go, ai-agents, llm, production, debugging]
permalink: /blog/go-binary-size-llm-sdk-dead-code/
faqs:
  - question: "Why is my Go binary so large after adding the OpenAI or Anthropic Go SDK?"
    answer: "NewClient in openai-go and anthropic-sdk-go constructs every API service. If anything in your binary calls reflect.Value.MethodByName with a non-constant name (text/template does), the Go linker keeps every exported method of every reachable type, so all of those services stay in the binary."
  - question: "How do I make the OpenAI Go SDK smaller in my binary?"
    answer: "Construct only the service you use, for example openai.NewChatCompletionService(opts...) instead of openai.NewClient(opts...), and prepend openai.DefaultClientOptions() so you keep the same defaults NewClient applies."
  - question: "How do I find out why Go dead-code elimination is not removing methods?"
    answer: "Look for reachable calls to reflect.Value.Method or MethodByName with a non-constant argument. The whydeadcode tool (github.com/aarzilli/whydeadcode) reads the linker's -dumpdep output and prints the call chain that disabled method elimination."
---

**Summary.** Our Go agent binary went from 92 MB to 129 MB when we replaced one LLM framework with another plus the official OpenAI and Anthropic Go SDKs. No single dependency was that big. The cause was two ordinary things combining: the SDKs' `NewClient` builds every API service, and a single `reflect` call elsewhere in the binary switches off the linker's ability to drop unused methods. Building only the services we use brought it back to 108 MB.

*Measured on linux/amd64 with `CGO_ENABLED=0 -trimpath -ldflags "-s -w"`, Go 1.27, openai-go v3.111.0, anthropic-sdk-go v1.84.0, December 2026.*

**Key takeaways**

- **`NewClient` is not free.** It constructs every service on the client: chat, files, images, audio, fine-tuning, vector stores, batches and more.
- **One `MethodByName` call disables method dead-code elimination** for the whole binary. `text/template` has one.
- **Together they keep every exported method of every service**, whether you call it or not.
- **Fix: build only the service you need,** with the SDK's default options prepended.
- **Add a size budget to CI** so the next dependency doesn't do this quietly.
{: .key-takeaways}

## The numbers

| Build | linux/amd64 |
|---|---|
| Before the change | 91.8 MB |
| After switching to the official SDKs | 129.1 MB (+41%) |
| Building only the services we use | 107.6 MB |

## Cause 1: `NewClient` builds every service

Here is the shape of `NewClient` in openai-go v3 (abridged):

```go
func NewClient(opts ...option.RequestOption) (r Client) {
	// ... default options ...
	r = Client{Options: opts}
	r.Completions = NewCompletionService(opts...)
	r.Chat = NewChatService(opts...)
	r.Embeddings = NewEmbeddingService(opts...)
	r.Files = NewFileService(opts...)
	r.Images = NewImageService(opts...)
	r.Audio = NewAudioService(opts...)
	r.FineTuning = NewFineTuningService(opts...)
	r.VectorStores = NewVectorStoreService(opts...)
	r.Batches = NewBatchService(opts...)
	// ... and more
	return
}
```

anthropic-sdk-go's `NewClient` does the same. This is a reasonable design for a client library: one object with everything on it. On its own it wouldn't cost much, because the Go linker normally drops methods nobody calls. That's where the second cause comes in.

## Cause 2: one `reflect` call turns off method elimination

The Go linker removes unreachable methods, unless the program might call a method by a name it only learns at run time. If any reachable code calls `reflect.Value.Method` or `reflect.Value.MethodByName` with a non-constant argument, the linker has to assume any exported method could be called, and keeps **all exported methods of all reachable types**.

`text/template` does exactly this: it looks up `{{ .Something }}` with `MethodByName`. So does a lot of common Go: expression engines, ORMs that inspect models, D-Bus bindings, and comparison libraries. In a real application it's very likely something in the dependency graph has one.

Combine the two and every exported method of every service `NewClient` created is kept: request builders, param types, union marshalers, pagination helpers for APIs you never call.

## Finding it in your binary

1. **See what's big.** `go tool nm -size -sort size ./bin | head -50` lists the largest symbols. Lots of SDK types you don't use is the tell.
2. **Confirm method elimination is off.** [whydeadcode](https://github.com/aarzilli/whydeadcode) reads the linker's dependency dump and prints the call chain that disabled it:

   ```bash
   go build -ldflags=-dumpdep -o /dev/null ./cmd/agent 2>&1 | whydeadcode
   ```

   Trust the first chain it prints; per its README, later ones can be false positives.

3. **Decide whether to fix the reflect call or the SDK construction.** Removing every `MethodByName` caller is usually impossible (it's in the standard library). Building less is usually easy.

## The fix: build only the service you use

Both SDKs export each service's constructor and their default options. `NewClient` prepends the defaults (base URL, API key from the environment, retries), so do the same:

```go
opts := append(openai.DefaultClientOptions(), userOpts...)
chat := openai.NewChatCompletionService(opts...)
// chat.New(ctx, params), chat.NewStreaming(ctx, params)
```

```go
opts := append(anthropic.DefaultClientOptions(), userOpts...)
messages := anthropic.NewMessageService(opts...)
```

Wrap this in one small constructor in your own code so every call site builds services the same way. That took us from 129.1 MB to 107.6 MB with no behavior change.

## What's left, and when to stop

The remaining growth over the original binary was mostly the SDKs' root packages: their `init()` functions register union types for APIs like realtime and responses, which keeps those types' marshal methods. You can't avoid that without dropping the SDK.

We tried a size-only experiment that replaced the official OpenAI SDK with a smaller community client for chat completions. It saved another 14 MB, but it meant porting and re-testing streaming. For us 108 MB was fine. Decide on a budget first, then stop when you're under it.

## Keep it from coming back

Add a size check to CI: build with your release flags and fail if the binary is over a budget (we use 110 MB, a little above where we landed). It's a ten-line script, and it turns "the binary got 40% bigger" from a surprise into a failing check on the pull request that caused it.

## Checklist {#checklist}

- [ ] Build with release flags and record the size before adding an SDK.
- [ ] `go tool nm -size -sort size` the result; look for SDK services you don't call.
- [ ] Run whydeadcode to see whether method elimination is off, and why.
- [ ] Replace `NewClient` with the specific service constructors plus `DefaultClientOptions()`.
- [ ] Add a binary-size budget to CI.

Related: [the usual suspects in agent frameworks](/blog/agent-framework-usual-suspects/), and [why we chose Go for agents](/blog/why-go/).
