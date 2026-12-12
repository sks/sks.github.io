---
layout: post
title: "Case Facts vs Public Records: Role-Based Access Control in Rego"
date: 2026-12-20 09:00:00 -0800
series: "Demystifying Open Policy Agent"
series_order: 4
description: "When a fact belongs in input (the case) and when it belongs in data (public records). Build RBAC, owner rules and a 'deny beats allow' supremacy clause in Rego."
tags: [opa, rego, rbac, authorization, policy-as-code, beginners]
permalink: /blog/rego-rbac-input-vs-data/
faqs:
  - question: "What is the difference between input and data in OPA?"
    answer: "Input is the case in front of the judge: who is asking, what they want to do, on what. It changes with every request. Data is public records loaded into OPA ahead of time: which roles exist, who holds them, who owns what. It changes occasionally."
  - question: "How do you do role-based access control (RBAC) in OPA?"
    answer: "Load a registry of users to roles and roles to permissions as data. Then write one rule: allow if some role of the user grants the requested action. Adding a user or a role means updating the records, not the policy."
  - question: "What does 'deny beats allow' mean in OPA?"
    answer: "Collect every reason to allow in one rule (for example granted), every reason to refuse in another (blocked), and decide with allow if { granted; not blocked }. A refusal always wins, so a new allow rule can never accidentally bypass a restriction."
  - question: "How do you write a function in Rego?"
    answer: "Write a rule with parameters, for example is_owner(user, doc) if data.documents[doc].owner == user. Call it like a function inside other rules."
  - question: "How does data get into OPA in production?"
    answer: "Usually through bundles: a compressed file of policies and data that OPA downloads on a schedule. You can also push data with OPA's REST API, or fetch it during evaluation with http.send, though that adds latency and a new way to fail."
---

**Quick answer.** **Input** is the **case** in front of the judge: who is asking, what they want, on what. **Data** is the **public record**: the role registry, the land registry, the list of owners. Records exist before any case arrives and are the same for every case. Keeping the two apart means you can change who may do what by **updating the records**, without amending a single law.

*This is Part 4 of [Demystifying Open Policy Agent](/series/demystifying-opa/). You'll use `some` from [Part 3](/blog/rego-loops-some-every-deny-messages/) and `default` from [Part 2](/blog/rego-basics-rules-and-or-undefined/).*

<div class="opa-career"></div>

## What you'll learn

- How to decide whether a fact belongs in the case or in the records
- Role-based access control (RBAC) in about six lines
- Owner rules, functions and helper laws
- The **supremacy clause**: why one "no" should beat every "yes"

## Case facts or public records?

You walk into a council office and say: *"I'm Priya, I'd like the key to community hall 3."*

- **What you said** is the **case** (input). It's different for every visitor.
- **The bookings register** behind the desk is the **record** (data). It was there before you arrived, and it's the same for everyone who asks.
- **The rule** the clerk follows ("only hand keys to the person who booked the hall") is the **law** (policy).

A test for where a fact belongs:

| Ask yourself | Put it in |
|---|---|
| Does it describe *this* request? (user, action, resource, time) | **input**, the case |
| Is it the same for many requests and changes only now and then? (roles, owners, settings) | **data**, the records |
| Is it a rule for combining them? | **policy**, the law |

## Case: the public registry

Role-based access control means **people hold roles, and roles grant permissions**. Alice is an editor; editors may read and write. The registry of who holds which role is a public record.

<div class="opa-lab" markdown="1" data-id="p4-records" data-title="The public registry" data-mode="court" data-roles="policy docket data" data-query="data.docs.allow" data-brief="Carol has just been appointed administrator: she may read, write and delete. Make her delete request succeed WITHOUT touching the law book. Edit only the public records." data-hint="In the records box, add &quot;carol&quot;: [&quot;admin&quot;] to user_roles, and an &quot;admin&quot; role with read, write and delete to role_permissions.">

```rego
package docs

default allow := false

allow if {
	some role in data.user_roles[input.user]
	input.action in data.role_permissions[role]
}
```

```json
[
  {"name": "Alice writes", "input": {"user": "alice", "action": "write"}, "expect": true},
  {"name": "Bob writes", "input": {"user": "bob", "action": "write"}, "expect": false},
  {"name": "Bob reads", "input": {"user": "bob", "action": "read"}, "expect": true},
  {"name": "Carol deletes", "input": {"user": "carol", "action": "delete"}, "expect": true}
]
```

```json
{
  "user_roles": {
    "alice": ["editor"],
    "bob": ["viewer"]
  },
  "role_permissions": {
    "viewer": ["read"],
    "editor": ["read", "write"]
  }
}
```

<details class="opa-lab__solution" data-role="data" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```json
{
  "user_roles": {
    "alice": ["editor"],
    "bob": ["viewer"],
    "carol": ["admin"]
  },
  "role_permissions": {
    "viewer": ["read"],
    "editor": ["read", "write"],
    "admin": ["read", "write", "delete"]
  }
}
```

</details>
</div>

**Starting score: 3 of 4.** Carol isn't in the records, so no law can find a role for her.

Read the law aloud: *"Allow if some role this person holds grants this action."*

- `data.user_roles[input.user]` looks up the person's roles in the registry. Square brackets with a fact inside mean "look up the entry named by this fact".
- `input.action in data.role_permissions[role]` checks that the action is among that role's permissions.

You just appointed an administrator **without changing the law**. In a real system those records come from your identity provider or HR system, and adding a teammate needs no policy review at all. Open the **Law map** tab: the 📜 diamonds are the records the law reads, the 📨 squares are case facts.

## Case: the supremacy clause

Roles aren't the whole story. People should be able to edit documents they **own**, even with a lowly "viewer" role. But the council also passed a higher rule: **archived documents are read-only for everyone.**

Here's the risk. Every time someone adds a new `allow` law, they must remember to respect the archive rule. Forget once, and there's a hole. Real constitutions solve this with a **supremacy clause**: some rules override all others.

<div class="opa-lab" markdown="1" data-id="p4-supremacy" data-title="The supremacy clause" data-mode="court" data-roles="policy docket data" data-query="data.docs.allow" data-brief="Archived documents are read-only for everyone, owners and editors included. Two cases currently break that rule. Restructure the law so one 'blocked' rule overrides every reason to allow." data-hint="Rename both allow rules to 'granted'. Add 'blocked if { input.action == &quot;write&quot;; data.documents[input.doc].archived }'. Then decide with: allow if { granted; not blocked }.">

```rego
package docs

default allow := false

# Your role permits it.
allow if {
	some role in data.user_roles[input.user]
	input.action in data.role_permissions[role]
}

# You own the document.
allow if {
	input.action in {"read", "write"}
	is_owner(input.user, input.doc)
}

# A function: true when user owns doc.
is_owner(user, doc) if data.documents[doc].owner == user
```

```json
[
  {"name": "Bob reads his notes", "input": {"user": "bob", "action": "read", "doc": "old-notes"}, "expect": true},
  {"name": "Bob edits his notes", "input": {"user": "bob", "action": "write", "doc": "old-notes"}, "expect": false},
  {"name": "Alice edits Q3 report", "input": {"user": "alice", "action": "write", "doc": "q3-report"}, "expect": true},
  {"name": "Alice edits old notes", "input": {"user": "alice", "action": "write", "doc": "old-notes"}, "expect": false}
]
```

```json
{
  "user_roles": {"alice": ["editor"], "bob": ["viewer"]},
  "role_permissions": {"viewer": ["read"], "editor": ["read", "write"]},
  "documents": {
    "q3-report": {"owner": "alice", "archived": false},
    "old-notes": {"owner": "bob", "archived": true}
  }
}
```

<details class="opa-lab__solution" data-role="policy" markdown="1"><summary>Show one solution (caps this case at 1 star)</summary>

```rego
package docs

default allow := false

# The supremacy clause: any block overrides every grant.
allow if {
	granted
	not blocked
}

# Your role permits it.
granted if {
	some role in data.user_roles[input.user]
	input.action in data.role_permissions[role]
}

# You own the document.
granted if {
	input.action in {"read", "write"}
	is_owner(input.user, input.doc)
}

# Archived documents are read-only for everyone.
blocked if {
	input.action == "write"
	data.documents[input.doc].archived
}

is_owner(user, doc) if data.documents[doc].owner == user
```

</details>
</div>

**Starting score: 2 of 4.** Bob (owner) and Alice (editor) can both write to an archived document.

There are two ways to fix it:

**Option A: patch each law.** Add `not data.documents[input.doc].archived` to both `allow` laws. It works today, but the next person who adds a third `allow` law has to remember it too.

**Option B: a supremacy clause.** Rename the reasons to allow to `granted`, put every reason to refuse in `blocked`, and decide once:

```rego
allow if {
	granted
	not blocked
}
```

Now there's exactly one place that says "no", and it beats every way of saying "yes". New `granted` laws can never bypass it. This is the shape most production policies settle on: **gather grants, gather blocks, and let blocks win.** Open the Law map after you solve it: `allow` now depends on `granted` and `blocked`, and you can see the whole constitution at a glance.

`is_owner(user, doc)` shows how to write a **function**: a law with parameters. Functions and small helper laws (`granted`, `blocked`) make policies read like plain English.

### Explain the verdict

Courts give reasons. With the set pattern from Part 3, your law can too:

```rego
reasons contains "your role does not allow this action" if not granted

reasons contains "this document is archived and read-only" if blocked
```

Ask for `data.docs` instead of `data.docs.allow` and the police get the verdict and the reasons in one call. For Bob editing his archived notes:

```json
{
  "allow": false,
  "blocked": true,
  "granted": true,
  "reasons": ["this document is archived and read-only"]
}
```

## How records reach the court in real life

In the labs you typed the records. In production, OPA usually gets them one of three ways:

| Method | How it works | Good for |
|---|---|---|
| **Bundles** | OPA downloads a `.tar.gz` of laws and records from a server every so often | Most setups. Simple, cacheable, keeps working if the server is down. |
| **Push API** | Your system sends updates to OPA's REST API (`PUT /v1/data/...`) | Records that change often |
| **`http.send`** | The law fetches records while judging | Last resort. Every verdict now waits on a network call that can fail. |

Two things to remember:

- **Records are a copy.** If someone loses admin at 10:00 and the next bundle arrives at 10:05, the court still sees them as admin until 10:05. Decide how fresh your records must be.
- **Don't load the whole archive.** OPA keeps records in memory. Load what the laws need (roles, owners), not your entire database.

## When the records are mostly relationships

If your permissions look like Google Drive ("you may see this file because it's in a folder shared with a group you belong to"), long chains of relationships get awkward to express as records. Systems built on Google's Zanzibar paper, such as OpenFGA and SpiceDB, are designed for that. OPA shines when verdicts depend on **attributes and rules**: roles, time, resource fields, request details. Many teams run both.

## Key takeaways

- **Input** = the case. **Data** = the public records. **Policy** = the law that combines them.
- RBAC is one law: *allow if some role of the person grants the action*. New staff and roles are **record updates, not law changes**.
- Use functions and helper laws so policies read like sentences.
- Write a **supremacy clause**: gather grants, gather blocks, let blocks win.
- Records in OPA are a cached copy. Know how stale they may be.

## Next up

Our law book is growing, and one typo could let the wrong person in. In [Part 5: Precedents](/blog/testing-rego-policies-opa-test/) you'll protect it with tests, the way courts protect consistency with precedent, and take a ruling to the court of appeal.

<script defer src="/assets/js/policy-court.js"></script>
