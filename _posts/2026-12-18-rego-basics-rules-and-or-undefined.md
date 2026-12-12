---
layout: post
title: "Rego Basics: How the Judge Reasons (AND, OR, Legal Vacuums and Loopholes)"
date: 2026-12-18 09:00:00 -0800
series: "Demystifying Open Policy Agent"
series_order: 2
description: "How OPA reasons about Rego laws: lines mean AND, repeated laws mean OR, 'undefined' is a legal vacuum, and conflicting laws stop the court. Five live cases."
tags: [opa, rego, policy-as-code, beginners]
permalink: /blog/rego-basics-rules-and-or-undefined/
faqs:
  - question: "How do you write AND in Rego?"
    answer: "Put the conditions on separate lines inside the same rule body. Every line must be true for the rule to be true. For example, allow if { input.height_cm >= 120; input.has_ticket } means tall enough AND has a ticket."
  - question: "How do you write OR in Rego?"
    answer: "Write the rule more than once with the same name. If any one of the definitions is true, the rule is true. Each extra definition works like an amendment that adds another way to qualify."
  - question: "What does undefined mean in OPA?"
    answer: "Undefined means no law gave an answer and there was no default: a legal vacuum. It is not the same as false. Over the REST API an undefined decision comes back as an empty JSON object {} with no result field."
  - question: "What happens when two Rego rules give different answers?"
    answer: "For a rule that must have a single value (like fine := 100), OPA refuses to decide and raises an eval_conflict_error. Use else to give the laws an order, or make the conditions mutually exclusive."
  - question: "What happens in Rego if a field is missing from the input?"
    answer: "Rego does not crash. Any expression that touches a missing field becomes undefined, so the line fails and the rule does not match. This is safe for allow rules but can create a loophole with not, because not of something undefined is true."
---

**Quick answer.** The judge reads a Rego law like a checklist: a law applies only when **every line in it is true** (AND). Writing **the same law twice** gives two ways to qualify (OR). When **no law covers a case** and there's no default, there is no verdict at all: OPA calls it **undefined**. When **two laws demand different verdicts**, the judge refuses to rule. Master these four ideas and Rego stops being mysterious.

*This is Part 2 of [Demystifying Open Policy Agent](/series/demystifying-opa/). New here? Start with [Part 1](/blog/what-is-open-policy-agent-plain-english/), which also explains how to play Policy Court.*

<div class="opa-career"></div>

## What you'll learn

- AND: every condition in a law must hold
- OR: amendments that add another way to qualify
- Undefined: the legal vacuum, and why every law needs a fallback
- Conflicts: what happens when two laws disagree, and how `else` sets an order
- The missing-fact loophole that catches almost everyone

## AND: every condition must hold

A theme park's safety code says: riders must be at least 120 cm tall **and** hold a ticket. In Rego, conditions on separate lines inside one law are joined with AND.

<div class="opa-lab" markdown="1" data-id="p2-and" data-title="The roller coaster code" data-mode="court" data-roles="policy docket" data-query="data.ride.allow" data-brief="The safety bar doesn't fit riders 200 cm or taller. Add a condition so Big Bo is refused, without refusing anyone else." data-hint="Add a third line inside the allow rule: the rider's height must be less than 200.">

```rego
package ride

default allow := false

allow if {
	input.height_cm >= 120
	input.has_ticket
}
```

```json
[
  {"name": "Tia, 150 cm, ticket", "input": {"height_cm": 150, "has_ticket": true}, "expect": true},
  {"name": "Sid, 100 cm, ticket", "input": {"height_cm": 100, "has_ticket": true}, "expect": false},
  {"name": "Big Bo, 205 cm, ticket", "input": {"height_cm": 205, "has_ticket": true}, "expect": false},
  {"name": "Nia, 150 cm, no ticket", "input": {"height_cm": 150, "has_ticket": false}, "expect": false}
]
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package ride

default allow := false

allow if {
	input.height_cm >= 120
	input.height_cm < 200
	input.has_ticket
}
```

</details>
</div>

**Starting score: 3 of 4.** Big Bo is let on the ride.

Click Sid's case and read the transcript: line 6 (`input.height_cm >= 120`) is red. The judge walks down the lines; the first one that isn't true ends that law. Since there's a default, the verdict falls back to `false`.

A line like `input.has_ticket` on its own means "this fact must be `true`". You don't need `== true`.

## OR: amendments add another way in

A museum lets you in if you have a ticket **or** you're a member. Rego has no `or` keyword. You write the law again: each version is another way to qualify.

<div class="opa-lab" markdown="1" data-id="p2-or" data-title="Three ways into the museum" data-mode="court" data-roles="policy docket" data-query="data.museum.allow" data-brief="New amendment: children under 5 get in free. Pass it without changing the two existing laws." data-hint="Add a third, separate allow rule about input.age.">

```rego
package museum

default allow := false

allow if input.has_ticket

allow if input.is_member
```

```json
[
  {"name": "Rosa, ticket", "input": {"age": 34, "has_ticket": true, "is_member": false}, "expect": true},
  {"name": "Omar, member", "input": {"age": 51, "has_ticket": false, "is_member": true}, "expect": true},
  {"name": "Ivy, age 4", "input": {"age": 4, "has_ticket": false, "is_member": false}, "expect": true},
  {"name": "Kai, no ticket", "input": {"age": 29, "has_ticket": false, "is_member": false}, "expect": false}
]
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package museum

default allow := false

allow if input.has_ticket

allow if input.is_member

allow if input.age < 5
```

</details>
</div>

**Starting score: 3 of 4.** Ivy (4) is turned away.

The rule that makes Rego click:

> **Lines inside one law are AND. Separate laws with the same name are OR.**

This is how real law grows too: by amendment. Each new way to qualify is its own short law. Nobody has to edit one giant sentence with eight "or"s and wonder where the brackets go.

## Undefined: the legal vacuum

Ask a judge to rule on a situation no law mentions. They can't say "guilty" or "innocent". There is simply **no ruling**. OPA calls this **undefined**.

When you ask for `allow`, and no `allow` law applies, and there is no `default`, the verdict is undefined: not `false`, just nothing.

<div class="opa-lab" markdown="1" data-id="p2-undefined" data-title="The legal vacuum" data-mode="court" data-roles="policy docket" data-query="data.library.allow" data-brief="Two cases land in NO RULING. The council wants a clear 'no' instead. Fix it with one line." data-hint="Add a fallback: default allow := false">

```rego
package library

allow if input.card_status == "active"
```

```json
[
  {"name": "Active card", "input": {"card_status": "active"}, "expect": true},
  {"name": "Expired card", "input": {"card_status": "expired"}, "expect": false},
  {"name": "No card at all", "input": {}, "expect": false}
]
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package library

default allow := false

allow if input.card_status == "active"
```

</details>
</div>

**Starting score: 1 of 3.** The expired card and the missing card both get no ruling at all.

### Why the vacuum is dangerous

Your app still has to *do* something. If the judge says nothing, the police have to guess, and many real security holes start with "the policy returned nothing and the code treated that as OK".

Over OPA's REST API the difference is plain:

```text
A law applied:          {"result": true}
The fallback applied:   {"result": false}
Legal vacuum:           {}
```

Two habits keep you safe:

1. **Give every law your app depends on a fallback.** `default allow := false` means "refused unless a law permits it". Engineers call this *failing closed*.
2. **In your app, treat a missing result as "refused"**, just in case.

## Conflict: when two laws disagree

What if two laws apply to the same case and demand *different* verdicts? A real court would have to decide which law wins. OPA refuses to guess: it stops with an error. Watch it happen.

<div class="opa-lab" markdown="1" data-id="p2-conflict" data-title="Two laws disagree" data-mode="court" data-roles="policy docket" data-query="data.traffic.fine" data-brief="A driver doing 95 km/h matches two fine laws at once, so the court declares a mistrial. Rewrite the laws so the most serious one is checked first." data-hint="Use else to give the laws an order: fine := 300 if {...} else := 100 if {...} else := 0">

```rego
package traffic

fine := 0 if input.speed <= 50

fine := 100 if input.speed > 50

fine := 300 if input.speed > 80
```

```json
[
  {"name": "Careful Cal, 40", "input": {"speed": 40}, "expect": 0},
  {"name": "Hasty Hana, 65", "input": {"speed": 65}, "expect": 100},
  {"name": "Rocket Rex, 95", "input": {"speed": 95}, "expect": 300}
]
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package traffic

fine := 300 if {
	input.speed > 80
} else := 100 if {
	input.speed > 50
} else := 0
```

</details>
</div>

**Starting score: 2 of 3.** Rex's case is a **mistrial**: OPA reports `eval_conflict_error`, because `fine` would be both 100 and 300.

That's a feature. A law that can only have one value (like a fine, or a speed limit) must never quietly pick one of two answers. The fix is to give the laws an **order of precedence** with `else`: try the first; if it doesn't apply, try the next. The final `else := 0` is the fallback.

Two operators to know:

- `:=` **assigns**. `fine := 300` means "the value is 300".
- `==` **compares**. `input.zone == "school"` is a check that's true or false.

(You'll also see a single `=` in older examples. It does both jobs in a clever way that confuses people. Stick to `:=` and `==`.)

## The loophole: missing facts

What does the judge do with a fact that isn't in the case file at all? In many programming languages, reading `input.user.name` when there's no `user` crashes the program. **Rego doesn't crash.** That line simply can't be proven, so it fails.

Usually that's safe: a permit law that can't see its facts doesn't grant the permit. But combine it with `not` and you get a loophole.

<div class="opa-lab" markdown="1" data-id="p2-not-trap" data-title="The loophole" data-mode="court" data-roles="policy docket" data-query="data.office.allow" data-brief="Mal's badge record misspells 'banned' as 'baned', so the ban never fires and Mal walks in. Close the loophole: a missing ban field must never count as 'not banned'." data-hint="Replace 'not input.banned' with a check that the field exists and is exactly false.">

```rego
package office

default allow := false

allow if {
	input.has_badge
	not input.banned
}
```

```json
[
  {"name": "Priya, badge", "input": {"has_badge": true, "banned": false}, "expect": true},
  {"name": "Theo, banned", "input": {"has_badge": true, "banned": true}, "expect": false},
  {"name": "Mal, typo in record", "input": {"has_badge": true, "baned": true}, "expect": false},
  {"name": "Gus, no badge", "input": {"has_badge": false, "banned": false}, "expect": false}
]
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package office

default allow := false

allow if {
	input.has_badge
	input.banned == false
}
```

</details>
</div>

**Starting score: 3 of 4.** Mal gets in.

Here's why. `input.banned` doesn't exist in Mal's case, so it's undefined. And `not` of undefined is **true**. The law reads "allow if there's a badge and the judge can't prove a ban", and with a typo, it can't.

The lesson: **`not` means "I could not prove this", not "this is false".** On facts that might be missing, check for the exact value you need instead.

## Cheat sheet

| You want | Write it like this | Court analogy |
|---|---|---|
| A safe fallback | `default allow := false` | No permit, no entry |
| A AND B | `A` and `B` on separate lines of one law | All conditions must hold |
| A OR B | `allow if A` and, separately, `allow if B` | An amendment adds a way in |
| NOT A | `not A` (careful with missing facts) | "Couldn't prove A" |
| A value, not just yes/no | `fine := 100 if input.speed > 50` | A sentence, not just a verdict |
| An order of precedence | `x := 1 if {...} else := 2 if {...} else := 3` | Which law is checked first |
| Assign / compare | `x := 5` / `x == 5`, `x != 5`, `x < 5` | |

## Key takeaways

- **Lines in a law are AND. Repeating a law is OR.**
- **Undefined is a legal vacuum**, not "no". Give every important law a `default`.
- Single-value laws that disagree cause a **conflict error**. Use `else` to set precedence.
- Missing facts make lines fail. That's safe for permits, and a **loophole** with `not`.

## Next up

Real cases come with lists: containers in a deployment, items in a cart, resources in a Terraform plan. In [Part 3: Inspections and Citations](/blog/rego-loops-some-every-deny-messages/) you'll inspect every item with `some` and `every`, and write laws that issue a **citation for every violation** instead of one bare "no".

<script defer src="/assets/js/policy-court.js"></script>
