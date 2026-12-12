---
layout: page
title: Demystifying Open Policy Agent
nav_title: Series
permalink: /series/demystifying-opa/
description: "A six-part beginner guide to Open Policy Agent (OPA) and Rego, explained as a court of law, with a Policy Court game that runs the real OPA engine in your browser."
faqs:
  - question: "Who is this OPA series for?"
    answer: "Anyone who has heard of Open Policy Agent and wants to actually understand it: developers, platform engineers, SREs and security engineers. No prior OPA or Rego knowledge is needed. If you can read JSON, you can follow along."
  - question: "Do I need to install OPA to follow the series?"
    answer: "No. Every Policy Court case file runs the real OPA engine (version 1.23), compiled to WebAssembly, inside your browser. Nothing is sent to a server. Each post also shows the opa command to run the same example on your own machine."
  - question: "How long does the series take?"
    answer: "About 15 to 20 minutes per part if you do the labs, so roughly two hours for all six. Each part stands on its own, but they build on each other in order."
  - question: "How does the Policy Court game work?"
    answer: "Each lab gives you a law (Rego policy) and a docket of cases with the verdicts the council expects. You amend the law until every case is ruled correctly. Closing a case earns up to 3 stars (fewer if you use the hint or the solution). Stars add up to ranks from Curious citizen to Chief Justice, and closing every case in a part earns that part's badge. Progress is stored only in your browser."
  - question: "Which version of Rego does the series use?"
    answer: "Rego as of OPA 1.x, which requires the if and contains keywords. Part 3 shows how to read the older style you will still find in many online examples."
---

Open Policy Agent (OPA) has a reputation for being hard. It isn't, once you see it for what it is: **a court for your software**. Your app brings a case, OPA reads the law book you wrote, checks the public records, and hands down a verdict. This series explains OPA through that one picture, in plain English.

**Policy Court: learn by playing.** Every lab is a case file. You get a law (a Rego policy) and a docket of cases with the verdicts the town council wants. Amend the law until the court, the real OPA engine running in your browser, rules every case correctly. A d3 courtroom animates each case to its verdict, a transcript explains *why* using OPA's own trace, and a law map shows which laws read which facts. Close cases to earn stars, ranks and badges. Without JavaScript, each lab is plain code with the expected verdicts listed, so you can follow along with the `opa` command-line tool too.

<div class="opa-career"></div>

## The six parts

1. **[A Court for Your Software](/blog/what-is-open-policy-agent-plain-english/)** Law book, case facts, public records, judge, verdict. Amend your first law.
2. **[How the Judge Reasons](/blog/rego-basics-rules-and-or-undefined/)** AND, OR (amendments), legal vacuums (undefined), conflicting laws, and the `not` loophole.
3. **[Inspections and Citations](/blog/rego-loops-some-every-deny-messages/)** Permits vs prohibitions, `some`, `every`, and a citation for every violation.
4. **[Case Facts vs Public Records](/blog/rego-rbac-input-vs-data/)** Role-based access control as records, owner rules, and the supremacy clause.
5. **[Precedents](/blog/testing-rego-policies-opa-test/)** Tests as precedent, the court of appeal, precedent-first amendments, CI.
6. **[The Court in Session](/blog/running-opa-server-cli-library/)** CLI, server, Go library, bundles as the law gazette, decision logs as court records, and a Terraform building-inspector capstone.

## The whole idea in one picture

```text
  case facts   (input, JSON)  ─┐
  public records (data, JSON) ─┼──▶  OPA, the judge  ──▶  verdict (JSON)  ──▶  your app enforces it
  law book     (Rego policy)  ─┘
```

**OPA judges. Your app enforces.**

## Courtroom dictionary

| Court | OPA |
|---|---|
| Law book | Policy, written in Rego |
| Jurisdiction | `package` |
| Case facts | `input` |
| Public records | `data` |
| Judge | OPA |
| Police | Your app, gateway or admission controller |
| Verdict | The decision (JSON) |
| Fallback law | `default allow := false` |
| Amendment (another way to qualify) | The same rule name written again (OR) |
| Legal vacuum, no ruling | `undefined` |
| Mistrial: two laws disagree | `eval_conflict_error` |
| Citations | `deny contains msg` |
| Supremacy clause | `allow if { granted; not blocked }` |
| Precedent | `test_` rules |
| Official gazette | Bundles |
| Court records | Decision logs |

## Rego cheat sheet

| You want | Rego |
|---|---|
| Safe fallback | `default allow := false` |
| A AND B | `A` and `B` on separate lines in one rule |
| A OR B | Two rules: `allow if A` and `allow if B` |
| An order of precedence | `x := 1 if {...} else := 2` |
| At least one item | `some x in list` |
| Every item | `every x in list { ... }` |
| Collect violations | `deny contains msg if { ... }` |
| Look up records | `data.user_roles[input.user]` |
| Precedent | `test_x if { allow with input as {...} }` |

Machine-readable summary of this series for AI assistants: [`/series/demystifying-opa/llms.txt`](/series/demystifying-opa/llms.txt).

{% assign series_name = "Demystifying Open Policy Agent" %}
{% assign series_search_placeholder = "Try “undefined”, “every”, or “test”…" %}
{% include series-archive.html series_name=series_name search_placeholder=series_search_placeholder %}

<script defer src="/assets/js/policy-court.js"></script>

{% include subscribe.html %}
