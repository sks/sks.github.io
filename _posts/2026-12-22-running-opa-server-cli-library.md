---
layout: post
title: "The Court in Session: Running OPA for Real, Plus a Terraform Capstone"
date: 2026-12-22 09:00:00 -0800
series: "Demystifying Open Policy Agent"
series_order: 6
mermaid: true
description: "Take the OPA court out of the browser: opa eval, the REST server, the Go library, bundles as the law gazette, decision logs as court records, and a Terraform capstone."
tags: [opa, rego, policy-as-code, terraform, kubernetes, authorization]
permalink: /blog/running-opa-server-cli-library/
faqs:
  - question: "How do I call OPA from my application?"
    answer: "Run OPA as a server (opa run --server) next to your app and POST the input to /v1/data/<package path>/<rule>, for example POST /v1/data/cinema/allow with body {\"input\": {...}}. The answer comes back as {\"result\": ...}. Go programs can also embed OPA as a library with the rego package."
  - question: "What does OPA return over the REST API when the decision is undefined?"
    answer: "An empty JSON object {} with no result field. Your application should treat a missing result as deny. Adding a default to the rule avoids this case entirely."
  - question: "How do policies get to OPA in production?"
    answer: "Most teams use bundles: OPA downloads a .tar.gz of policies and data from an HTTP server or object store on a schedule, checks it, and switches to it without restarting. Bundles can be signed so OPA rejects tampered policies."
  - question: "What is Conftest?"
    answer: "Conftest is a command-line tool built on OPA for checking configuration files such as Terraform plans, Kubernetes YAML and Dockerfiles in CI. It runs your Rego deny rules against the files and fails the build if any message is produced."
  - question: "Is OPA fast enough to call on every request?"
    answer: "Usually yes. OPA keeps policies and data in memory and is typically deployed next to the app (same host or pod), so there is no long network hop. Simple policies commonly evaluate in well under a millisecond. Avoid http.send in hot paths and load only the data the policy needs."
---

**Quick answer.** The judge can sit in four kinds of court: as a **command-line tool** (`opa eval`, great for scripts and CI), as a **server** your apps call over HTTP (the most common), as a **library** inside a Go program, or compiled to **WebAssembly** (which is how every lab in this series ran in your browser). In production, new laws arrive as **bundles** (think of the official gazette where laws are published), and OPA keeps **decision logs** (the court records) so every verdict can be explained later.

*This is the final part of [Demystifying Open Policy Agent](/series/demystifying-opa/). It ends with a capstone case that pulls together everything from Parts 1 to 5.*

<div class="opa-career"></div>

## What you'll learn

- The four ways to run OPA and when to pick each one
- Calling OPA's REST API, and the "empty answer" trap
- Bundles (publishing new laws) and decision logs (court records)
- Where OPA plugs in: Kubernetes, Terraform, API gateways
- Capstone: a building inspector checking Terraform plans before anything is built

## Four ways to run OPA

| Mode | What it looks like | Use it when |
|---|---|---|
| **CLI** | `opa eval`, `opa test` | Scripts, CI pipelines, trying things out |
| **Server** | `opa run --server`, apps call `http://localhost:8181` | Any language; the usual choice for services |
| **Go library** | `import "github.com/open-policy-agent/opa/v1/rego"` | Your app is written in Go and you want no extra process |
| **WebAssembly** | `opa build -t wasm` | Browsers, edge workers, other languages that can run Wasm |

The rules you write are the same in all four. Only the way you ask the question changes.

## 1. The command line

You've seen this in earlier parts:

```bash
opa eval --data cinema.rego --input input.json --format raw "data.cinema.allow"
```

It's perfect for quick checks and for CI. Point `--data` at a folder to load every `.rego` and `.json` file in it.

## 2. OPA as a server

This is how most apps use OPA. You run it next to your service (same machine, or the same Kubernetes pod as a "sidecar") so every question is a fast local call.

```bash
opa run --server --addr localhost:8181 cinema.rego
```

Then any program in any language can ask:

```bash
curl -s localhost:8181/v1/data/cinema/allow \
  -H 'Content-Type: application/json' \
  -d '{"input": {"age": 21}}'
```

```json
{"result": true}
```

Notice two things:

1. **The URL is the rule's path.** `data.cinema.allow` becomes `/v1/data/cinema/allow`.
2. **The input is wrapped**: you send `{"input": { ... }}`, not the bare object.

### The empty answer trap

If the rule is **undefined** (no match, no default; see Part 2), OPA does not return `false`. It returns this:

```json
{}
```

No `result` at all. Code like `if response["result"] == False: deny()` would let that request through. Two defenses, and you should use both:

- Give every decision rule a `default`.
- In your app, treat a missing `result` as **deny**.

```mermaid
flowchart LR
  R["Request arrives"] --> A["App builds input JSON"]
  A --> O["POST /v1/data/cinema/allow"]
  O --> Q{"result field?"}
  Q -- "true" --> OK["Allow"]
  Q -- "false" --> NO["Deny"]
  Q -- "missing" --> NO
```

## 3. OPA as a Go library

If your service is written in Go, you can skip the extra process and embed OPA directly:

```go
package main

import (
	"context"
	"fmt"

	"github.com/open-policy-agent/opa/v1/rego"
)

func main() {
	ctx := context.Background()

	// Prepare once at startup: this parses and compiles the policy.
	query, err := rego.New(
		rego.Query("data.cinema.allow"),
		rego.Load([]string{"cinema.rego"}, nil),
	).PrepareForEval(ctx)
	if err != nil {
		panic(err)
	}

	// Evaluate on every request: this is the fast part.
	input := map[string]any{"age": 21}
	results, err := query.Eval(ctx, rego.EvalInput(input))
	if err != nil {
		panic(err)
	}
	fmt.Println("allowed:", results.Allowed())
}
```

The important habit: **prepare once, evaluate many times.** Compiling the policy is the slow part; evaluating is quick.

## 4. WebAssembly

`opa build -t wasm` compiles a policy into a small WebAssembly module you can run from JavaScript, edge runtimes, or other languages, without OPA itself. It supports most, but not all, built-in functions.

(The Policy Court labs in this series did something slightly different: they ran the *whole* OPA engine compiled to WebAssembly, plus its tracer, so you could amend laws live and read transcripts. The source is in the [`samples/opa-playground-wasm`](https://github.com/sks/sks.github.io/tree/main/samples/opa-playground-wasm) folder of this site's repository.)

## Publishing laws: bundles are the official gazette

A new law means nothing until every court has a copy. Copying `.rego` files onto servers by hand doesn't scale, so OPA subscribes to a **bundle**: a `.tar.gz` file of policies and data from any web server or cloud storage bucket.

```yaml
# opa-config.yaml
services:
  policy-store:
    url: https://policies.example.com

bundles:
  authz:
    service: policy-store
    resource: bundles/authz.tar.gz
    polling:
      min_delay_seconds: 30
      max_delay_seconds: 60
```

```bash
opa build -b policies/ -o authz.tar.gz   # make the bundle in CI
opa run --server --config-file opa-config.yaml
```

OPA checks the new bundle before switching to it, keeps the last good one if the download fails, and can verify a **signature** so nobody can slip in a tampered policy. Your CI pipeline from Part 5 now becomes: test, build bundle, upload. Every OPA picks up the change within a minute, without a single app redeploy.

## Court records: decision logs

OPA can record every decision: the input, the policy version, and the result. Turn it on in the same config file:

```yaml
decision_logs:
  console: true   # or send them to a service with  service: <name>
```

Now "why was this request allowed on 3 March?" has an answer: find the log entry, see the exact input and bundle version, and replay it with `opa eval`.

Be careful what goes into the input, because it ends up in the logs. OPA can **mask** fields (like tokens or personal data) before logging them, using a special `system.log.mask` policy.

## Where OPA plugs in

```mermaid
flowchart TB
  subgraph build["Before deploy"]
    TF["Terraform plan JSON"] --> CT["Conftest + Rego"]
    CI["CI pipeline"] --> CT
  end
  subgraph runtime["At runtime"]
    K["Kubernetes API"] --> GK["Gatekeeper (OPA inside)"]
    E["Envoy / API gateway"] --> SC["OPA sidecar"]
    APP["Your service"] --> SC
  end
```

- **Conftest** runs your `deny` rules against config files (Terraform plans, Kubernetes YAML, Dockerfiles) in CI.
- **Gatekeeper** runs OPA inside Kubernetes and rejects workloads that break the rules before they're created.
- **Envoy and API gateways** ask an OPA sidecar about every HTTP request before it reaches your service.
- **Your own service** can call OPA for fine-grained, in-app decisions like the RBAC from Part 4.

Same language and same tests everywhere. That's the real payoff.

## Capstone: the building inspector

Time to use everything: citations (Part 3), `some` (Part 3), `not` used carefully (Part 2), records for settings (Part 4).

**The story.** Before Terraform builds anything in the cloud, it can print its plan as JSON (`terraform show -json plan.out`). Think of each plan as **building plans submitted to the council**. You are the building inspector: write a citation for every code violation before construction starts. The cases below are trimmed-down real plan files.

<div class="opa-lab" markdown="1" data-id="p6-building-code" data-title="The building inspector" data-mode="court" data-verdict="citations" data-roles="policy docket data" data-query="data.terraform.deny" data-brief="New building code: every aws_instance must carry an owner tag, so someone answers for it. Add the law with the citation sprintf(&quot;%s: add an owner tag&quot;, [rc.address])." data-hint="Copy Rule 2's shape: some rc in changes; rc.type == &quot;aws_instance&quot;; not rc.change.after.tags.owner; then the msg line.">

```rego
package terraform

# Only inspect resources being created or updated.
changes contains rc if {
	some rc in input.resource_changes
	some action in rc.change.actions
	action in {"create", "update"}
}

# Rule 1: no public storage buckets.
deny contains msg if {
	some rc in changes
	rc.type == "aws_s3_bucket_acl"
	rc.change.after.acl in {"public-read", "public-read-write"}
	msg := sprintf("%s: buckets must not be public", [rc.address])
}

# Rule 2: only approved machine sizes (the list is a public record).
deny contains msg if {
	some rc in changes
	rc.type == "aws_instance"
	not rc.change.after.instance_type in data.allowed_instance_types
	msg := sprintf("%s: instance type %s is not approved", [rc.address, rc.change.after.instance_type])
}
```

```json
[
  {"name": "Tidy plan", "expect": [], "input": {"resource_changes": [
    {"address": "aws_s3_bucket_acl.logs", "type": "aws_s3_bucket_acl", "change": {"actions": ["create"], "after": {"acl": "private"}}},
    {"address": "aws_instance.api", "type": "aws_instance", "change": {"actions": ["create"], "after": {"instance_type": "m6i.large", "tags": {"owner": "team-api"}}}}
  ]}},
  {"name": "Risky plan", "expect": ["aws_instance.api: add an owner tag", "aws_instance.api: instance type x2iedn.32xlarge is not approved", "aws_s3_bucket_acl.logs: buckets must not be public"], "input": {"resource_changes": [
    {"address": "aws_s3_bucket_acl.logs", "type": "aws_s3_bucket_acl", "change": {"actions": ["create"], "after": {"acl": "public-read"}}},
    {"address": "aws_instance.api", "type": "aws_instance", "change": {"actions": ["create"], "after": {"instance_type": "x2iedn.32xlarge", "tags": {"team": "api"}}}}
  ]}},
  {"name": "Demolition only", "expect": [], "input": {"resource_changes": [
    {"address": "aws_instance.old_worker", "type": "aws_instance", "change": {"actions": ["delete"], "after": null}}
  ]}}
]
```

```json
{
  "allowed_instance_types": ["t3.small", "t3.medium", "m6i.large"]
}
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package terraform

changes contains rc if {
	some rc in input.resource_changes
	some action in rc.change.actions
	action in {"create", "update"}
}

deny contains msg if {
	some rc in changes
	rc.type == "aws_s3_bucket_acl"
	rc.change.after.acl in {"public-read", "public-read-write"}
	msg := sprintf("%s: buckets must not be public", [rc.address])
}

deny contains msg if {
	some rc in changes
	rc.type == "aws_instance"
	not rc.change.after.instance_type in data.allowed_instance_types
	msg := sprintf("%s: instance type %s is not approved", [rc.address, rc.change.after.instance_type])
}

# Rule 3: every machine needs an owner.
deny contains msg if {
	some rc in changes
	rc.type == "aws_instance"
	not rc.change.after.tags.owner
	msg := sprintf("%s: add an owner tag", [rc.address])
}
```

</details>
</div>

**Starting score: 2 of 3.** The risky plan gets two citations, but the council's new code says it should get three.

Notice "Demolition only": deleting a machine is never cited, because the `changes` helper only inspects creates and updates. Open the Law map: `deny` reads `changes` and the 📜 `data.allowed_instance_types` record, and `changes` reads 📨 `input.resource_changes`.

In a real pipeline, the inspector runs on every pull request:

```bash
terraform plan -out plan.out
terraform show -json plan.out > plan.json
conftest test plan.json    # or: opa eval --data policy/ --input plan.json "data.terraform.deny"
```

No citations: construction continues. Any citations: the build fails and prints them, so whoever opened the pull request knows exactly what to fix.

## Ten mistakes to avoid

1. **No `default` on a decision rule.** Undefined sneaks through as "not false".
2. **Treating a missing `result` as allow** in your app.
3. **`not input.field` on a field that might be missing.** Missing makes `not` true.
4. **Off-by-one boundaries** (`>` instead of `>=`). Test the boundary.
5. **Several `allow` rules and one forgotten restriction.** Use "deny beats allow".
6. **Putting secrets or personal data in the input**, then logging every decision.
7. **`http.send` in a hot path.** Every decision now waits on the network.
8. **Loading your whole database as data.** OPA keeps it all in memory.
9. **Copying policies by hand to servers.** Use bundles.
10. **No tests in CI.** Policies are code that guards everything else.

## When OPA isn't the right tool

Being honest helps you choose well:

- **Only Kubernetes, and your team prefers YAML over a new language?** Kyverno writes policies as Kubernetes resources.
- **Mostly "who is related to what" (shared folders, org charts, groups of groups)?** Relationship-based systems like OpenFGA or SpiceDB fit better.
- **You want a language that can be mathematically analyzed, for app authorization?** Look at Cedar.
- **One small app with two rules?** Just write an `if` statement.

OPA's strengths are being general-purpose (any JSON, anywhere), a single language across many systems, a mature tool chain, and a large community under the Cloud Native Computing Foundation, where it is a graduated project.

## The whole series on one page

| Part | Big idea |
|---|---|
| [1. A court for your software](/blog/what-is-open-policy-agent-plain-english/) | Case facts + law book + records → verdict. OPA judges, your app enforces. |
| [2. How the judge reasons](/blog/rego-basics-rules-and-or-undefined/) | Lines = AND, amendments = OR, legal vacuums, conflicts, loopholes. |
| [3. Inspections and citations](/blog/rego-loops-some-every-deny-messages/) | Permits vs prohibitions, `some`, `every`, `deny contains msg`. |
| [4. Case facts vs public records](/blog/rego-rbac-input-vs-data/) | RBAC as records, owner rules, the supremacy clause. |
| [5. Precedents](/blog/testing-rego-policies-opa-test/) | `test_` rules, `with`, boundaries, precedent first, CI. |
| 6. The court in session (this post) | CLI, server, library, gazette (bundles), court records (logs), Terraform. |

## Key takeaways

- Same Rego, four ways to run it: **CLI, server, Go library, WebAssembly**.
- Over HTTP, an undefined decision comes back as **`{}`**. Treat a missing result as deny.
- **Bundles** ship policies to OPA; **decision logs** let you prove what happened.
- OPA plugs into Kubernetes, Terraform, gateways and your own code, all with one language.

Thanks for following along. If you've closed every case, you can now read, write, test and run real OPA policies, and you've earned the right to call yourself Chief Justice. The best next step is to pick one `if` statement guarding something important in your own code, and move it into a tested policy.

<script defer src="/assets/js/policy-court.js"></script>
