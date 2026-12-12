# Policy Court engine (OPA compiled to WebAssembly)

The "Policy Court" labs in the [Demystifying Open Policy Agent](https://productionnotes.dev/series/demystifying-opa/) series run the real OPA engine in the reader's browser. This folder is its source.

- `court.go` holds the engine. It wraps OPA's `rego`, `ast`, `topdown` (tracer) and `tester` packages:
  - **court**: judges a docket of cases against one law (policy), returning each verdict plus a transcript (lines evaluated, conditions that failed, laws that fired, `print()` output).
  - **law map**: parses the law and lists each rule and the `input.*`, `data.*` and other rules it reads, for the d3 graph.
  - **appeal**: runs `test_` rules (precedents) with OPA's real test runner.
- `main_js.go` (`js && wasm` only) exposes them as `opaCourt(policy, data, query, docket)`, `opaLawMap(policy)`, `opaAppeal(policy, tests, data)` and `opaVersion()`. All return a JSON string and never throw. It calls `window.__opaReady()` once loaded.
- `main_check.go` (native only) checks the posts: `make check` finds every `<div class="opa-lab">` in `_posts/`, runs its starting law and its solution through the same engine, prints the starting score and fails if any solution doesn't close its case. Run it after editing a lab, and keep the "Starting score" sentence in the post in step.
- `make build` compiles the engine with `GOOS=js GOARCH=wasm`, gzips it to `assets/opa/opa-<version>.wasm.gz`, and copies the matching `wasm_exec.js` from your Go install.
- `assets/js/policy-court.js` loads the engine and d3 on demand and turns each lab into the game (courtroom, transcript, law map, stars, ranks, badges). Its top comment documents the lab markup contract.

When you bump the OPA version, update `ENGINE_URL` in `assets/js/policy-court.js` too, so browsers don't serve a cached old engine.
