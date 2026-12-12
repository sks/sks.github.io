---
layout: post
title: "Precedents: Testing Rego Policies So No Typo Opens the Door"
date: 2026-12-21 09:00:00 -0800
series: "Demystifying Open Policy Agent"
series_order: 5
description: "Treat OPA tests as legal precedents: test_ rules, 'with input as', table tests, test-first amendments, print debugging and CI. Two live appeal-court cases."
tags: [opa, rego, testing, ci, policy-as-code, beginners]
permalink: /blog/testing-rego-policies-opa-test/
faqs:
  - question: "How do you test an OPA policy?"
    answer: "Write rules whose names start with test_ in a file ending in _test.rego. Inside each test, evaluate a rule against a made-up case using 'with input as {...}' and check the verdict. Run them with opa test . -v."
  - question: "What does 'with' do in Rego tests?"
    answer: "'with' temporarily replaces input or part of data for one expression, for example allow with input as {\"age\": 21}. It lets one test try many cases against the same policy without changing any files."
  - question: "How do I debug a Rego policy?"
    answer: "Add print() calls inside rules and run opa test -v or opa eval; the printed values appear in the output. For a full account of how OPA reached a verdict, use opa eval --explain=full."
  - question: "How do I check test coverage for Rego?"
    answer: "Run opa test . --coverage. It reports which lines of the policy the tests reached, so you can spot laws no precedent ever exercises."
  - question: "Should I lint Rego?"
    answer: "Yes. opa fmt fixes formatting, opa check --strict catches mistakes such as unused variables, and Regal, the community Rego linter, catches style and correctness problems. Run all three in CI."
---

**Quick answer.** Courts stay consistent by following **precedent**: past rulings the law must keep honouring. OPA tests are exactly that. Write rules named **`test_something`** in a file ending in **`_test.rego`**, describe a made-up case with **`with input as {...}`**, state the verdict it must produce, and run **`opa test . -v`**. If an amendment breaks a precedent, the court of appeal overturns it before it ever reaches users.

*This is Part 5 of [Demystifying Open Policy Agent](/series/demystifying-opa/). The two cases below run OPA's real test runner in your browser.*

<div class="opa-career"></div>

## What you'll learn

- Why precedents matter more for laws than tests do for most code
- `test_` rules and the `with` keyword
- Using a failing precedent to find a real bug
- Writing the precedent *before* the amendment (test-first)
- Table tests, print debugging, coverage, linting and CI

## Why bother?

A bug in most code makes a feature misbehave. A bug in a law **lets the wrong person in** or **locks everyone out**, usually at the worst moment.

Laws are also easy to test. They take JSON in and give JSON out. No database, no network, no browser. There's no excuse to skip it.

## Anatomy of a precedent

```rego
package cinema_test

import data.cinema

test_adult_allowed if {
	cinema.allow with input as {"age": 30}
}

test_child_refused if {
	not cinema.allow with input as {"age": 10}
}
```

- The test file has its own package (`cinema_test`) and `import`s the law it checks.
- **Any rule starting with `test_` is a precedent.** It's upheld if the rule is true.
- **`with input as {...}`** brings a made-up case to court for that one line. You can also swap records: `with data.user_roles as {...}`.
- `not cinema.allow` checks the verdict is `false` (or undefined).

## Case: the overturned ruling

The council's law: 18 and over may watch. One clerk wrote the law, another wrote the precedents. **One precedent is overturned.** In the courtroom, overturned precedents land in the red lane. Read which one, then fix the *law* (precedents encode what the council decided; they're not the thing to change).

<div class="opa-lab" markdown="1" data-id="p5-appeal-bug" data-title="The overturned ruling" data-mode="appeal" data-roles="policy tests" data-brief="Make every precedent stand by fixing the law, not the tests." data-hint="Compare the law's comparison operator with the precedent about exactly 18.">

```rego
package cinema

default allow := false

allow if input.age > 18
```

```rego
package cinema_test

import data.cinema

test_adult_allowed if {
	cinema.allow with input as {"age": 30}
}

test_child_refused if {
	not cinema.allow with input as {"age": 10}
}

test_exactly_18_allowed if {
	cinema.allow with input as {"age": 18}
}

test_missing_age_refused if {
	not cinema.allow with input as {}
}
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package cinema

default allow := false

allow if input.age >= 18
```

</details>
</div>

**Starting score: 3 of 4 precedents upheld.** `test_exactly_18_allowed` is overturned: the law says `>` where the council meant `>=`. This off-by-one mistake is the most common bug in policies, and a **boundary precedent** (exactly 18) is what catches it.

Also look at `test_missing_age_refused`. Remember the loophole from Part 2: missing facts make lines fail. This precedent guarantees a case with no age ends in "no", and it keeps guaranteeing it after every future amendment.

### What precedents to write

1. **A clear yes.**
2. **A clear no.**
3. **The boundary.** Exactly 18. Exactly midnight. Exactly the limit.
4. **Missing or odd facts.** Empty case, missing field, wrong type (`"age": "eighteen"`).
5. **Each way in.** One precedent per `allow` / `granted` law.
6. **Each way out.** One precedent per `deny` / `blocked` law.

## Case: precedent first, amendment second

Good lawmakers write down *what the law must do* before drafting it. Here the council has already added two new precedents for a new safety amendment. They're failing, because the amendment isn't written yet. Your job: draft it.

This lab also shows a **table of precedents**: many cases listed as data and checked together with `every` (from Part 3).

<div class="opa-lab" markdown="1" data-id="p5-precedents" data-title="A table of precedents" data-mode="appeal" data-roles="policy tests" data-brief="New safety amendment: riders between 120 and 139 cm need an adult with them. Riders 140 cm and up may ride alone. The precedents are already written; amend the law until the table is upheld." data-hint="Change the first law to 140 cm. Add a second allow law for 120 cm and up that also requires input.with_adult.">

```rego
package ride

default allow := false

allow if {
	input.height_cm >= 120
	input.has_ticket
}
```

```rego
package ride_test

import data.ride

cases := [
	{"name": "tall with ticket", "input": {"height_cm": 150, "has_ticket": true}, "want": true},
	{"name": "too short", "input": {"height_cm": 100, "has_ticket": true, "with_adult": true}, "want": false},
	{"name": "no ticket", "input": {"height_cm": 150, "has_ticket": false}, "want": false},
	{"name": "130 cm with an adult", "input": {"height_cm": 130, "has_ticket": true, "with_adult": true}, "want": true},
	{"name": "130 cm alone", "input": {"height_cm": 130, "has_ticket": true}, "want": false},
	{"name": "empty case", "input": {}, "want": false},
]

test_ride_table if {
	every c in cases {
		got := ride.allow with input as c.input
		print(c.name, "got", got, "want", c.want)
		got == c.want
	}
}
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package ride

default allow := false

allow if {
	input.height_cm >= 140
	input.has_ticket
}

allow if {
	input.height_cm >= 120
	input.has_ticket
	input.with_adult
}
```

</details>
</div>

**Starting score: 0 of 1.** The whole table is one precedent, and the "130 cm alone" row fails it.

That reveals the trade-off of tables: when one fails, you learn *that* it failed, not *which row*. That's what the `print` line is for: on your machine, `opa test -v` prints each row's result. Many teams keep separate precedents for the most important cases and use a table for the long tail.

## Debugging: print and explain

When a verdict surprises you, you have two tools.

**`print()`** works anywhere in a law and writes to the output of `opa test -v` and `opa eval`:

```rego
allow if {
	print("checking age", input.age)
	input.age >= 18
}
```

**`--explain`** gives the full court transcript of how OPA reached its verdict:

```bash
opa eval --data cinema.rego --input input.json --explain=full "data.cinema.allow"
```

It's long, but it never lies. (The transcripts in the Policy Court game are a friendly summary of this same trace.)

## Running precedents on your machine

```text
policies/
  cinema.rego
  cinema_test.rego
```

```bash
opa test policies/ -v           # run every precedent, show each result and print() output
opa test policies/ --coverage   # which law lines the precedents reached
opa fmt --write policies/       # tidy the formatting
opa check --strict policies/    # catch mistakes such as unused variables
```

The `--coverage` report lists lines no precedent reaches. An `allow` law with zero coverage is an untested door.

For a second opinion, [Regal](https://github.com/open-policy-agent/regal) is the community Rego linter. It catches things like `not` on a fact that might be missing, unclear names, and old-style syntax.

## Every amendment goes through appeal

Here's a minimal GitHub Actions workflow. No amendment can merge until formatting, checks and every precedent pass:

```yaml
name: policy
on: [pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: open-policy-agent/setup-opa@v2
        with:
          version: latest
      - run: opa fmt --fail policies/
      - run: opa check --strict policies/
      - run: opa test policies/ -v
```

Pin `version` to a specific OPA release once you're happy, so an upgrade can't surprise you mid-sprint.

## Key takeaways

- Precedents are Rego rules named `test_...` in `_test.rego` files.
- **`with input as {...}`** brings a made-up case to court; `with data.x as {...}` swaps records.
- Always cover **the boundary** and **missing facts**. They catch the most bugs.
- Write the **precedent first**, then the amendment.
- Run `opa fmt`, `opa check --strict` and `opa test` in CI so no unchecked law reaches production.

## Next up

The laws work and they're protected by precedent. In the final part, [The Court in Session](/blog/running-opa-server-cli-library/), we take OPA out of the browser: as a command-line tool, a server your apps call, and a library in your code. Then you'll play the capstone: a building inspector checking a Terraform plan.

<script defer src="/assets/js/policy-court.js"></script>
