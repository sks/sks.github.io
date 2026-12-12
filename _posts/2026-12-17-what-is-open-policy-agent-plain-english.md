---
layout: post
title: "What Is Open Policy Agent? Think of It as a Court for Your Software"
date: 2026-12-17 09:00:00 -0800
series: "Demystifying Open Policy Agent"
series_order: 1
mermaid: true
description: "Open Policy Agent (OPA) explained as a court of law: laws, case facts, public records, verdicts. Play Policy Court and amend your first Rego law in the browser."
tags: [opa, rego, policy-as-code, authorization, beginners]
permalink: /blog/what-is-open-policy-agent-plain-english/
faqs:
  - question: "What is Open Policy Agent in one sentence?"
    answer: "Open Policy Agent (OPA) is a free, open-source program that acts like a judge for software: it takes the facts of a request (input), applies laws written in a language called Rego (the policy), optionally consults known records (data), and returns a verdict as JSON."
  - question: "Does OPA block requests by itself?"
    answer: "No. OPA is the judge, not the police. It only returns a verdict. Your application, API gateway or Kubernetes admission controller asks OPA and then enforces the answer."
  - question: "Is OPA only for Kubernetes?"
    answer: "No. OPA judges any JSON. People use it for API authorization, Kubernetes admission, Terraform plan checks, CI pipelines and application permissions."
  - question: "What is the difference between authentication and authorization, and which one does OPA do?"
    answer: "Authentication answers 'who are you?' (login, tokens). Authorization answers 'what are you allowed to do?'. OPA does authorization. It expects someone else to have already checked the person's identity and put it in the input."
  - question: "What is Policy Court?"
    answer: "The interactive lab used in this series. Each lab gives you a law (Rego policy) and a docket of cases with the rulings the council expects. You amend the law until the real OPA engine, running in your browser, rules every case correctly. You earn stars, ranks and badges as you go."
---

**Quick answer.** Open Policy Agent (OPA) is a **judge for your software**. Your app brings it a case: the facts of a request, as JSON. OPA looks the case up in the **law book** you wrote in a language called **Rego**, checks any **public records** it was given, and hands back a **verdict**, also as JSON. Your app then acts on the verdict, the way police act on a court ruling.

That's the whole idea. This series explains the rest with that one picture, and every lab is a small courtroom game you play in your browser.

*This is Part 1 of [Demystifying Open Policy Agent](/series/demystifying-opa/). Each "Case file" box below runs the real OPA engine (version 1.23) inside your browser. Nothing is sent to a server.*

<div class="opa-career"></div>

## What you'll learn

- Why rules hidden inside code are like laws nobody wrote down
- The courtroom vocabulary: law book, case facts, records, judge, verdict
- How to read the Policy Court game, then amend your first law
- What OPA is *not*, so you don't expect the wrong things from it

## The problem: unwritten laws

Picture a company with twelve services. Each one has code like this somewhere:

```python
if user.role == "admin" or (user.team == doc.team and doc.status != "archived"):
    allow()
```

That's a law. It decides who may do what. But it's an **unwritten** law: buried in code, in twelve places, in four languages.

Now imagine a town that ran like that. Every shop keeper decides the rules for themselves. Then:

1. **A citizen asks** "Am I allowed to do this?" Nobody can point to the rule.
2. **The council changes a rule.** Someone has to visit all twelve shops and hope each one updates it the same way.
3. **A judge asks** "What was the rule on 3 March, and why was this allowed?" There's no record.

Real societies solved this centuries ago. They **wrote the laws down in one place**, appointed **judges** to apply them, and kept **court records**. OPA does the same thing for software.

## The courtroom, mapped to OPA

| In court | In OPA | Cinema example |
|---|---|---|
| **The law book** | The **policy**, written in Rego | "No one under 18 sees an 18-rated film" |
| **The case facts** | The **input**: JSON describing this request | `{"age": 15, "film": "Space Zombies"}` |
| **Public records** | The **data**: facts known ahead of time (optional) | The list of films and their age ratings |
| **The judge** | **OPA** | Reads the law, looks at the facts, decides |
| **The verdict** | The **decision**, as JSON | `false` |
| **The police** | **Your app** (or gateway) | Lets the person in or stops them |

Engineers call the police the *Policy Enforcement Point* and the judge the *Policy Decision Point*. You don't need the jargon. Remember one line: **OPA judges; your app enforces.**

```mermaid
flowchart LR
  U["Someone tries<br/>to do something"] --> P["Your app<br/>(the police)"]
  P -- "case facts (input JSON)" --> J["OPA<br/>(the judge)"]
  L["Law book<br/>(Rego policy)"] --> J
  R["Public records<br/>(data JSON)"] --> J
  J -- "verdict (JSON)" --> P
  P --> A["Allow, refuse,<br/>or ask a human"]
```

## How to play Policy Court

Each lab is a **case file** with two rows of tabs: the inputs on top, the results below.

- 📖 **The law book** tab: a Rego policy you can edit.
- 📂 **The docket** tab: a list of cases. Each case has facts (`input`) and the verdict the **town council** wants (`expect`).
- ⚖️ **Run** sends every case to the judge at once. The **courtroom** shows each case travelling to its verdict lane. Green means the court ruled the way the council wanted; red means it didn't.
- 📝 **The transcript** tab explains *why* for the case you click in the courtroom: which laws applied and which conditions failed. The matching lines light up in the law book.
- ★ Make every ruling match to close the case. You get 3 stars, 2 if you used the hint, 1 if you peeked at the solution. Stars add up to ranks and badges across the series.

Your job in most labs: **amend the law** until the court rules every case the way the council wants. (Engineers will notice this is test-driven development. Lawmakers call it "drafting".)

## Case 1: the age law

<div class="opa-lab" markdown="1" data-id="p1-age-law" data-title="The age law" data-mode="court" data-roles="policy docket" data-query="data.cinema.allow" data-brief="The council lowered the age for 18-rated films from 21 to 18. Amend the law so all four rulings match." data-hint="Look at the number in the allow rule. Click Cleo's case to see which line refused her.">

```rego
package cinema

default allow := false

allow if input.age >= 21
```

```json
[
  {"name": "Ana, 25", "input": {"age": 25}, "expect": true},
  {"name": "Ben, 15", "input": {"age": 15}, "expect": false},
  {"name": "Cleo, 18", "input": {"age": 18}, "expect": true},
  {"name": "Dev, 17", "input": {"age": 17}, "expect": false}
]
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package cinema

default allow := false

allow if input.age >= 18
```

</details>
</div>

**Starting score: 3 of 4 rulings match.** Cleo (18) is refused, but the council wants her let in.

Let's read the law line by line:

- `package cinema` names the **jurisdiction**: the section of the law book these rules live in. That's why the question we ask the judge is `data.cinema.allow`: "under cinema law, is this allowed?"
- `default allow := false` is the **fallback law**: "if no law below says yes, the answer is no." Many legal systems for permits work this way: you may not open a restaurant unless a license says you can.
- `allow if input.age >= 21` is the **actual law**: "it is allowed if the person's age is 21 or more."

The question you send the judge is called a **query**. Every rule lives under `data`, and you ask for it by its path. When you change `21` to `18`, Cleo's case moves to the green ALLOWED lane, and the case is closed.

Notice what you did *not* change: the docket. In real life the docket is your users' requests. You change the **law**, and every future case follows it.

## Case 2: an amendment with a reason

Good courts explain their rulings. A Rego law can produce any JSON value, not just `true` or `false`, so it can give a reason too.

<div class="opa-lab" markdown="1" data-id="p1-guardian" data-title="The guardian amendment" data-mode="court" data-roles="policy docket" data-query="data.cinema.allow" data-brief="New amendment: children may watch films rated 13 or lower if an adult comes with them. Add one law so Mia gets in, but Sam (a 10-year-old at an 18-rated film) still doesn't." data-hint="Write a second allow rule. It needs two conditions on separate lines: the child is with an adult, AND the film's min_age is 13 or less.">

```rego
package cinema

default allow := false

allow if input.age >= input.film.min_age

reason := "Enjoy the film!" if allow

reason := "Sorry, this film is for older viewers." if not allow
```

```json
[
  {"name": "Mia, 12, with mum", "input": {"age": 12, "with_adult": true, "film": {"title": "Ocean Quest", "min_age": 13}}, "expect": true},
  {"name": "Leo, 12, alone", "input": {"age": 12, "with_adult": false, "film": {"title": "Ocean Quest", "min_age": 13}}, "expect": false},
  {"name": "Zoe, 16, alone", "input": {"age": 16, "with_adult": false, "film": {"title": "Ocean Quest", "min_age": 13}}, "expect": true},
  {"name": "Sam, 10, with dad", "input": {"age": 10, "with_adult": true, "film": {"title": "Night Terror", "min_age": 18}}, "expect": false}
]
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package cinema

default allow := false

allow if input.age >= input.film.min_age

allow if {
	input.with_adult
	input.film.min_age <= 13
}

reason := "Enjoy the film!" if allow

reason := "Sorry, this film is for older viewers." if not allow
```

</details>
</div>

**Starting score: 3 of 4.** Mia is refused.

Three things this case teaches:

1. **A law can be written more than once.** `reason` has two definitions. Only one can be true for any case, so they never clash.
2. **Writing `allow` a second time adds another way in.** The two `allow` laws are joined by **OR**: if *either* is true, the verdict is `true`. That's how you write an amendment without touching the original law.
3. **Lines inside one law are joined by AND.** Your new law needs *both* "with an adult" and "rated 13 or lower". Part 2 is all about this.

Open the **Law map** tab. It draws the law book as a graph: which laws read which case facts (📨) and which laws depend on other laws. `reason` depends on `allow`; `allow` reads `input.age`, `input.film` and `input.with_adult`. Pick different cases above the map and watch each law turn green (true) or red (false) for that case.

## What OPA is not

Knowing the edges saves a lot of confusion.

- **OPA is not the police.** It returns a verdict. If your app ignores it, nothing stops the request.
- **OPA is not the passport office.** *Authentication* ("who are you?": passwords, tokens, single sign-on) happens before the case reaches court. OPA does *authorization* ("what may you do?") and trusts the identity in the case facts.
- **OPA is not the national archive.** It can hold some records in memory, but your business data lives elsewhere.
- **OPA is not only for Kubernetes.** It judges any JSON: API requests, Terraform plans, CI pipelines, app permissions.

## Where OPA sits as a judge

| Court | The question OPA rules on |
|---|---|
| An API or microservice | "May this user call `DELETE /invoices/42`?" |
| Kubernetes (via Gatekeeper) | "May this workload run? Does it run as root?" |
| Terraform (via Conftest) | "Does this plan create a public storage bucket?" |
| CI/CD pipelines | "May this branch deploy to production on a Friday?" |
| API gateways (like Envoy) | "Should this HTTP request reach the service?" |

One judge, one law language, many courts. Learn Rego once and reuse it everywhere.

## Why not keep unwritten laws (if-statements)?

| | Laws inside app code | Laws in OPA |
|---|---|---|
| Where the laws live | Scattered across services and languages | One law book, one language |
| Changing a law | Change and redeploy every service | Publish the amended law; every court follows it |
| "Who may do X?" | Read every code base | Read the law book |
| Proving the law works | Mixed into app tests | Tested on its own against precedents (Part 5) |
| Court records | Whatever each app logs | OPA can record every verdict |
| Extra moving part | No | Yes: you run OPA or embed it |

**When OPA is overkill:** one small app with two simple rules that rarely change. An `if` statement is fine. OPA pays off when laws are shared, change often, or must be explained to someone outside the team.

## Run it on your own machine (optional)

Install the `opa` tool (macOS: `brew install opa`; others: the [official install guide](https://www.openpolicyagent.org/docs/#running-opa)). Save the law as `cinema.rego`, one case's facts as `input.json`, and ask the judge:

```bash
opa eval --data cinema.rego --input input.json --format raw "data.cinema.allow"
```

It prints `true` or `false`. The browser game simply runs this once per case on the docket.

## Key takeaways

- OPA is a **judge**: case facts (input) + law book (policy) + public records (data) → verdict (JSON).
- **OPA judges; your app enforces.**
- `default allow := false` is the fallback law: no permit, no entry.
- Writing a law twice means **OR**; lines inside one law mean **AND**.
- OPA does authorization, not authentication.

## Next up

In [Part 2: Rego Basics](/blog/rego-basics-rules-and-or-undefined/) you'll learn how the judge reasons: AND, OR, what happens when **no law covers a case** (the legal vacuum called *undefined*), what happens when **two laws disagree**, and a loophole that catches almost everyone.

<script defer src="/assets/js/policy-court.js"></script>
