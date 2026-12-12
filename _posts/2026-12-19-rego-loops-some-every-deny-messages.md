---
layout: post
title: "Inspections and Citations: some, every, and Writing Every Ticket in Rego"
date: 2026-12-19 09:00:00 -0800
series: "Demystifying Open Policy Agent"
series_order: 3
description: "How Rego inspects lists: 'some' finds one offender, 'every' demands full compliance, and 'deny contains msg' writes a citation for each violation. Live cases."
tags: [opa, rego, policy-as-code, kubernetes, beginners]
permalink: /blog/rego-loops-some-every-deny-messages/
faqs:
  - question: "How do you loop over a list in Rego?"
    answer: "You don't write a for loop. You write 'some item in list' inside a rule, and OPA tries every item for you. The rule matches if at least one item makes all the other lines true."
  - question: "What is the difference between some and every in Rego?"
    answer: "'some x in list' means at least one item must pass the checks. 'every x in list { ... }' means all items must pass. An empty list passes every and fails some, so add count(list) > 0 if an empty list should fail."
  - question: "What does deny contains msg mean in Rego?"
    answer: "It builds a set called deny. Each rule that matches adds one message, like a police officer writing one ticket per violation. Your app gets every problem at once. An empty set means no violations."
  - question: "What is the difference between allow rules and deny rules in OPA?"
    answer: "Allow rules work like permits: nothing is allowed unless a rule grants it (default allow := false). Deny rules work like prohibitions: everything is fine unless a rule finds a violation. Many real policies use deny rules because they can explain each problem."
---

**Quick answer.** Real cases contain lists, and Rego inspects them without loops. **`some x in list`** asks "is there at least one offender?". **`every x in list { ... }`** asks "does everyone comply?". And **`deny contains msg if { ... }`** works like an inspector with a ticket book: it writes **one citation per violation**, so the user can fix everything in one go.

*This is Part 3 of [Demystifying Open Policy Agent](/series/demystifying-opa/). If AND, OR and undefined are new, read [Part 2](/blog/rego-basics-rules-and-or-undefined/) first.*

<div class="opa-career"></div>

## What you'll learn

- Two legal traditions: **permits** (allow rules) and **prohibitions** (deny rules)
- `some`: finding one offender
- `every`: demanding everyone complies, and its empty-list surprise
- `deny contains msg`: a citation for every violation
- Comprehensions: making a list of names, owners or totals from a case

## Permits versus prohibitions

Laws come in two flavours, and Rego supports both:

| Tradition | Everyday example | Rego shape | Verdict |
|---|---|---|---|
| **Permit** | "No driving without a licence." Forbidden unless allowed. | `default allow := false` plus `allow if ...` | `true` / `false` |
| **Prohibition** | "No parking on yellow lines." Fine unless a rule is broken. | `deny contains msg if ...` | a list of citations, empty if clean |

Parts 1 and 2 used permits. This part uses prohibitions, which is what most infrastructure policies (Kubernetes, Terraform, CI) look like, because a list of citations tells people exactly what to fix.

## Our cases: software deployments

The cases here are requests to run some software **containers**. You don't need to know containers. For this post, a container is an item with a `name`, an `image` (the software to run, with a version after the `:`), and maybe `limits`:

```json
{
  "containers": [
    {"name": "web", "image": "registry.example.com/web:1.4.2", "limits": {"memory": "256Mi"}},
    {"name": "cache", "image": "redis:latest"}
  ]
}
```

Platform teams enforce laws like *"no `:latest` versions"* (you never know what you'll get) and *"every container needs a memory limit"* (so one container can't starve its neighbours).

## some: find one offender

<div class="opa-lab" markdown="1" data-id="p3-some" data-title="Find one offender" data-mode="court" data-roles="policy docket" data-query="data.pods.uses_latest" data-brief="The inspector only checks the FIRST container, so the shop's :latest cache slips through. Make the law inspect every container." data-hint="Replace input.containers[0] with: some c in input.containers, then check c.image on the next line.">

```rego
package pods

default uses_latest := false

uses_latest if {
	endswith(input.containers[0].image, ":latest")
}
```

```json
[
  {"name": "Shop", "input": {"containers": [{"name": "web", "image": "registry.example.com/web:1.4.2"}, {"name": "cache", "image": "redis:latest"}]}, "expect": true},
  {"name": "Blog", "input": {"containers": [{"name": "blog", "image": "registry.example.com/blog:2.0"}]}, "expect": false},
  {"name": "API", "input": {"containers": [{"name": "api", "image": "registry.example.com/api:latest"}]}, "expect": true},
  {"name": "Empty", "input": {"containers": []}, "expect": false}
]
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package pods

default uses_latest := false

uses_latest if {
	some c in input.containers
	endswith(c.image, ":latest")
}
```

</details>
</div>

**Starting score: 3 of 4.** The shop's second container is never inspected.

Read `some c in input.containers` as **"pick any container, call it `c`"**. The judge tries each one. If *any* container makes the following lines true, the law applies.

`endswith` is one of OPA's many built-in functions. Others you'll use often: `startswith`, `contains`, `count`, `lower`, `split`, `sprintf`, `regex.match`, `time.now_ns`. See the [built-in functions reference](https://www.openpolicyagent.org/docs/policy-reference/#built-in-functions).

## every: everyone must comply

<div class="opa-lab" markdown="1" data-id="p3-every" data-title="Everyone must comply" data-mode="court" data-roles="policy docket" data-query="data.pods.all_limited" data-brief="This law passes a deployment if ANY container has a memory limit. The council wants EVERY container limited, and an empty deployment should not pass." data-hint="Use: every c in input.containers { c.limits.memory }. Then add a separate line, count(input.containers) > 0, because 'every' is true for an empty list.">

```rego
package pods

default all_limited := false

all_limited if {
	some c in input.containers
	c.limits.memory
}
```

```json
[
  {"name": "All limited", "input": {"containers": [{"name": "web", "limits": {"memory": "256Mi"}}, {"name": "cache", "limits": {"memory": "128Mi"}}]}, "expect": true},
  {"name": "Cache unlimited", "input": {"containers": [{"name": "web", "limits": {"memory": "256Mi"}}, {"name": "cache"}]}, "expect": false},
  {"name": "Nothing to run", "input": {"containers": []}, "expect": false}
]
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package pods

default all_limited := false

all_limited if {
	count(input.containers) > 0
	every c in input.containers {
		c.limits.memory
	}
}
```

</details>
</div>

**Starting score: 2 of 3.** "Cache unlimited" passes because `web` has a limit.

Watch the trap as you fix it: switch to `every` alone, and "Nothing to run" flips to ALLOWED. **"Every container has a limit" is true when there are no containers**, just as "every unicorn in this room is purple" is true in a room with no unicorns. If an empty list should fail, say so with `count(input.containers) > 0`.

| | Means | Empty list |
|---|---|---|
| `some x in xs` | At least one item matches | Fails |
| `every x in xs { ... }` | All items match | Passes |

## Citations: write every ticket

A single "refused" is frustrating. Imagine a parking officer who only tells you about one problem, you fix it, and they come back with the next. A good inspector writes **every ticket at once**.

In Rego:

```rego
deny contains msg if {
	# ...the violation...
	msg := "what is wrong"
}
```

Read it as **"the set `deny` contains `msg` if this violation is found."** Each matching law adds one citation. No violations means an empty set: the case is clean.

<div class="opa-lab" markdown="1" data-id="p3-citations" data-title="Write every ticket" data-mode="court" data-verdict="citations" data-roles="policy docket" data-query="data.pods.deny" data-brief="New law: every image must come from registry.example.com/. Write the citation as sprintf(&quot;%s: image must come from registry.example.com&quot;, [c.name]) so the tickets match the council's wording exactly." data-hint="Copy one of the deny rules. Use 'not startswith(c.image, &quot;registry.example.com/&quot;)' as the violation check.">

```rego
package pods

deny contains msg if {
	some c in input.containers
	endswith(c.image, ":latest")
	msg := sprintf("%s: do not use :latest", [c.name])
}

deny contains msg if {
	some c in input.containers
	not c.limits.memory
	msg := sprintf("%s: add a memory limit", [c.name])
}
```

```json
[
  {"name": "Clean shop", "input": {"containers": [{"name": "web", "image": "registry.example.com/web:1.4.2", "limits": {"memory": "256Mi"}}]}, "expect": []},
  {"name": "Messy cache", "input": {"containers": [{"name": "cache", "image": "redis:latest"}]}, "expect": ["cache: add a memory limit", "cache: do not use :latest", "cache: image must come from registry.example.com"]},
  {"name": "Outside sidecar", "input": {"containers": [{"name": "sidecar", "image": "docker.io/envoy:1.30", "limits": {"memory": "64Mi"}}]}, "expect": ["sidecar: image must come from registry.example.com"]}
]
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package pods

deny contains msg if {
	some c in input.containers
	endswith(c.image, ":latest")
	msg := sprintf("%s: do not use :latest", [c.name])
}

deny contains msg if {
	some c in input.containers
	not c.limits.memory
	msg := sprintf("%s: add a memory limit", [c.name])
}

deny contains msg if {
	some c in input.containers
	not startswith(c.image, "registry.example.com/")
	msg := sprintf("%s: image must come from registry.example.com", [c.name])
}
```

</details>
</div>

**Starting score: 1 of 3.** The new registry law doesn't exist yet. Click "Messy cache" to see its citations printed as tickets in the transcript.

Why prohibitions with citations are so popular:

- **Users see every problem at once.** One round trip instead of five.
- **A new law never touches the others.** Each one is its own small block.
- **The police stay simple.** "If there are no citations, go ahead. Otherwise show them."

`sprintf` fills in a template: each `%s` is replaced by the next value in the list. Because `deny` is a **set**, the same ticket can't be written twice.

Notice that `not c.limits.memory` is fine here. In Part 2, `not` on a missing fact created a loophole that let someone *in*. Here a missing limit is exactly the violation we're looking for, so "couldn't prove there's a limit" is the right test.

## Comprehensions: summarise a case

Sometimes you want to reshape facts rather than judge them, for example to list the names of the offenders in a report. A **comprehension** does that in one line:

```rego
offenders := [c.name |
	some c in input.containers
	endswith(c.image, ":latest")
]
```

Read it as **"a list of `c.name`, for each container `c` whose image ends with `:latest`"**. The part before `|` is what to collect; the part after says where from and which ones.

| Shape | Brackets | Example |
|---|---|---|
| List | `[ ... ]` | `[c.name \| some c in xs]` |
| Set (no duplicates) | `{ ... }` | `{c.image \| some c in xs}` |
| Object (key: value) | `{ key: value ... }` | `{c.name: c.image \| some c in xs}` |

## A note on older law books

You'll find a lot of Rego online written like this:

```rego
deny[msg] {
	container := input.containers[_]
	endswith(container.image, ":latest")
	msg := "..."
}
```

That's the older style. `input.containers[_]` means "any container" (the `_` means "I don't care about the position"). OPA 1.0 changed the language to require `if` and `contains`, and `some ... in` reads more clearly. The ideas are the same; translate as you read.

## Key takeaways

- **Permits** say "no unless allowed" (`default allow := false`). **Prohibitions** say "fine unless a violation is found" (`deny contains msg`).
- `some x in list` = **at least one**. `every x in list { }` = **all**, and it passes an empty list.
- `deny contains msg if { ... }` writes **one citation per violation**. Empty set = clean.
- Comprehensions build lists, sets and objects from a case in one line.

## Next up

So far every fact arrived with the case. But some facts live in **public records**: who holds which role, who owns which document. In [Part 4: Case Facts vs Public Records](/blog/rego-rbac-input-vs-data/) you'll build role-based access control and learn the supremacy clause: why one "no" should beat every "yes".

<script defer src="/assets/js/policy-court.js"></script>
