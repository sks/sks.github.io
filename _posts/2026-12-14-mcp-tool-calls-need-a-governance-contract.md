---
layout: post
title: "MCP Tool Calls Need a Governance Contract"
date: 2026-12-14 09:00:00 -0800
description: "MCP can say who may call a server, but not what governance decided about one call. Why agents need decisions as data, tied to a turn, and what a shared contract should hold."
tags: [ai-agents, mcp, governance, security, open-source]
image: /assets/images/og-governance.png
permalink: /blog/mcp-tool-calls-need-a-governance-contract/
faqs:
  - question: "What is MCP tool governance?"
    answer: "Deciding, per tool call, whether an agent may run a tool: allow it, deny it, or hold it until a person approves. A governance contract is the shared shape both sides use to say which conversation a call belongs to and what was decided."
  - question: "Why isn't MCP authorization enough to govern tool calls?"
    answer: "MCP authorization (OAuth 2.1) decides whether a client may talk to a server at all. It says nothing about one call: whether policy allowed it, denied it, or is waiting for an approval, and which conversation turn that decision belongs to."
  - question: "Why put governance data in _meta instead of tool arguments?"
    answer: "The model writes tool arguments, so it could forge or drop anything placed there. MCP reserves _meta for metadata that clients and servers attach to their messages, outside the model's control, which is where a binding and a decision belong."
  - question: "Is there an open specification for MCP tool governance?"
    answer: "One draft is published at stackgenhq.github.io/mcp-tool-governance: a JSON Schema, examples, versioning rules and twelve conformance cases, under the Apache 2.0 license. It is a proposal, not part of the MCP specification."
---

**Summary.** MCP lets a server know who is calling. It gives the server no clean way to tell the agent what governance decided about a single tool call. So a denial shows up as error text, a call that's waiting on a human looks like a failure, and nobody can tie the call back to the conversation turn it came from. Below: what breaks, what a shared contract between agents and servers should carry, and one draft of that contract.

*As of December 2026. Disclosure: I work at StackGen and I'm one of the authors of the draft described below.*

## A small scene

Picture an agent asked to clean up a staging bucket. It calls `delete_objects`. Your policy layer says "not without a human" and returns an error: `human approval required`.

The agent has no idea what that means. To the model, it's just another failed tool call. So it does what models do with failures: tries again with slightly different arguments, then tries a different tool, then tells the user "the delete tool seems to be broken." Meanwhile someone on your team approves the request in Slack, and that approval goes nowhere, because nothing connects it to the call that asked for it.

Nobody did anything wrong here. The agent, the server and the approver each did their job. They just had no shared language for "this call is waiting on a person."

## The gap

[The last post](/blog/agent-workspaces-have-no-governance-plane/) covered what's missing when lots of agent tools run inside one company: one identity, an outside policy decision point, shared credentials, correlated audit. Those are questions of *who* and *where*. This one is smaller and comes earlier: *what actually crosses the wire* when a governed tool call gets decided.

MCP already has the pieces around it:

- **Authorization** ([OAuth 2.1](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization)) decides whether a client may talk to a server at all.
- **Tool annotations** like `destructiveHint` and `readOnlyHint` describe a tool, not a decision. The spec tells clients to treat them as untrusted unless they come from a trusted server.
- **Tool results** carry `content` and an `isError` flag.

None of these can say, for one call, "policy denied this, and here's why" or "this is waiting on approval `appr-77`." A server that enforces policy ends up stuffing that answer into an error message and hoping.

## What goes wrong without a contract

Put a policy layer in front of an agent's tools and you'll hit these four fast:

| Problem | What people see |
| --- | --- |
| A denial is just error text | The agent can't tell a policy block from a crash. It retries, rephrases, or tells the user the tool is broken. |
| "Waiting for approval" is also error text | The agent gives up or loops. When someone approves, nothing links the approval back to the call, so the work starts over. |
| The server can't tie a call to a conversation turn | Policy, the decision log and approvals all act blind to which session and step they serve. The audit log says "this tool ran," not "this tool ran because of that request." |
| A client release that changes the format looks like a wave of denials | Operators go chasing "users are getting blocked" when the real cause is a version mismatch. |

Every team that runs into this invents its own fix. A magic prefix in the error string. A custom header. An extra tool argument. Each one works for exactly one client talking to exactly one server.

## Why tool arguments are the wrong place

The obvious shortcut is to add `session_id` or `approved_id` to the tool's input schema. I get the appeal. But that puts governance data in the one place the model writes. A model can drop it, guess it, or get talked into forging it by a prompt injection. An approval id typed by the model isn't an approval.

MCP has a better channel for this: `_meta`. The spec reserves it for metadata that clients and servers attach to their own messages, under namespaced keys, and the client fills it in outside the model's reach. A binding the client puts there, and a decision the server puts there, stay invisible to the model unless the client decides to show them.

## What a governance contract should carry

Working backwards from the failures above, the list is short:

1. **A binding on every governed call.** The client says which session, turn and tool call this is, so policy and audit act for the right conversation. When it replays an approved call, the binding carries the approval id too.
2. **The decision as data, not prose.** The server returns one of a few outcomes: `allow`, `deny` with a reason, or `needs_approval` with an approval id. Now a client can show "waiting for approval" and pick up where it left off once it's granted.
3. **Discovery before the first call.** The server advertises in its capabilities that it speaks the contract, which versions it accepts and which `_meta` keys it reads. A client finds a mismatch at connect time, not from a refused call in the middle of a task.
4. **Versioning that tolerates growth.** Receivers ignore fields they don't recognize, and never grant anything because of them. Adding an optional field breaks nobody. Only a breaking change bumps the version.
5. **One voice for governance.** Only the server that actually governs a call gets to attach a decision. A gateway has to strip any decision an upstream server slipped into a result it's relaying. Otherwise a tool could approve itself.
6. **Explicit refusals.** Malformed binding, missing id, unsupported version: each gets refused before the tool runs, with a reason operators can count separately from real policy denials.
7. **Conformance cases.** A list of bindings a server must accept or refuse, so two implementations can check they agree without reading each other's code.

## One draft

We published a draft of this as an open MCP extension, `io.github.stackgenhq/tool-governance`, at [stackgenhq.github.io/mcp-tool-governance](https://stackgenhq.github.io/mcp-tool-governance/). It has a JSON Schema, examples, versioning rules and twelve conformance cases, all Apache 2.0. Version 1 is a draft, and I expect it to change.

A client binds a call in `_meta`:

```json
"_meta": {
  "io.github.stackgenhq/tool-governance": {
    "version": 1,
    "session_id": "sess-0f3c",
    "turn_id": "turn-12",
    "batch_id": "attempt-1",
    "tool_call_id": "call-a1"
  }
}
```

A server that holds the call for a person answers with a decision the client can act on:

```json
"result": {
  "isError": true,
  "content": [{"type": "text", "text": "human approval required"}],
  "_meta": {
    "io.github.stackgenhq/tool-governance": {
      "version": 1,
      "decision": "needs_approval",
      "approval_id": "appr-77",
      "reason": "human approval required"
    }
  }
}
```

Notice the text content is still there. A client that's never heard of the extension behaves exactly as it does today. A client that does know it can show the pending approval, and once it's granted, replay the call with `approved_id`. That's the staging-bucket scene from the top, fixed.

The draft is small on purpose. It doesn't pick a policy language, an approval UI or an identity scheme. It only pins down the shape of the question and the shape of the answer.

## From a policy to a decision: a working Rego example

The contract doesn't care how you decide, but it helps to see one end to end. Here's an [Open Policy Agent](/blog/why-opa-for-ai-agent-guardrails/) policy whose output is exactly the decision object above. The server passes the `_meta` binding and the tool call in as `input`, and approvals granted so far as `data.approvals`.

```rego
package mcp.governance

import rego.v1

# Calls with no valid binding are refused before policy even runs.
binding_ok if {
	input.binding.version == 1
	input.binding.session_id != ""
	input.binding.tool_call_id != ""
}

destructive if input.tool.name in {"delete_objects", "drop_table", "terminate_instances"}

# An approval only counts for the exact call it was granted for.
approved if {
	some a in data.approvals
	a.id == input.binding.approved_id
	a.tool_call_id == input.binding.tool_call_id
}

default decision := {"decision": "allow"}

decision := {"decision": "deny", "reason": "invalid governance binding"} if not binding_ok

decision := {"decision": "deny", "reason": "production is read-only for agents"} if {
	binding_ok
	input.tool.arguments.env == "prod"
	destructive
}

decision := {
	"decision": "needs_approval",
	"approval_id": sprintf("appr-%s", [input.binding.tool_call_id]),
	"reason": "human approval required",
} if {
	binding_ok
	destructive
	not input.tool.arguments.env == "prod"
	not approved
}
```

I wrote seven `opa test` cases for it (OPA 1.23), and they read like a mini conformance suite:

| Input | Decision |
| --- | --- |
| `list_objects` in staging, valid binding | `allow` |
| Any tool, empty binding | `deny`: invalid governance binding |
| `delete_objects` in staging | `needs_approval`, `approval_id: appr-call-a1` |
| Same call replayed with `approved_id: appr-call-a1` | `allow` |
| Replayed with an approval granted to a *different* call | `needs_approval` (approval ignored) |
| `delete_objects` with no `env` argument | `needs_approval` |
| `delete_objects` in prod | `deny`: production is read-only |

The sixth row is the one that bit me. My first draft said `input.tool.arguments.env != "prod"`. When `env` is missing, that comparison is undefined in Rego, the rule doesn't fire, and the delete falls through to the default `allow`. Writing it as `not input.tool.arguments.env == "prod"` fails closed. It's a good reminder that "the model left out an argument" is a case your policy has to handle on purpose.

## What a contract doesn't solve

Honestly, the wire format is the easy part. The hard parts are still open:

- **Identity.** The binding names a session and a turn, not a person. Tying a call to a verified human still needs [MCP authorization](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization) and, when an agent acts on someone's behalf, token exchange ([RFC 8693](https://www.rfc-editor.org/rfc/rfc8693)).
- **Policy.** Who decides, and by what rules, sits outside the contract. An external decision point speaking the [OpenID AuthZEN Authorization API](https://openid.net/specs/authorization-api-1_0.html) fits nicely behind it.
- **Audit across hops.** The ids in the binding help, but joining records across tools still needs [W3C Trace Context](https://www.w3.org/TR/trace-context/).
- **Clients.** A decision as data only helps if clients read it. Today, most just show tool errors as text.

## Open questions

These are the ones I keep going back and forth on:

1. **Should this live in MCP itself?** An extension can move fast. A core field would reach every client. Where's the line?
2. **How should clients present `needs_approval`?** Pause the whole turn? Keep working on other steps? Hand control back to the person?
3. **What about chains of gateways?** "Only the governing server speaks" is simple with one gateway. With two, which one owns the decision?
4. **How much should the binding carry?** Session and turn are enough inside one platform. Cross-company audit may want more, and every field you add is one more field someone can get wrong.

If you're building an MCP client or server and you've hit any of this, I'd really like to hear how you handled it. Find me on [GitHub](https://github.com/sks) or [LinkedIn](https://linkedin.com/in/sabithks).

## Sources

- MCP authorization: [modelcontextprotocol.io specification](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization)
- MCP tool annotations and `_meta`: [modelcontextprotocol.io specification](https://modelcontextprotocol.io/specification/2025-06-18)
- Tool governance extension draft: [stackgenhq.github.io/mcp-tool-governance](https://stackgenhq.github.io/mcp-tool-governance/), source at [github.com/stackgenhq/mcp-tool-governance](https://github.com/stackgenhq/mcp-tool-governance)
- OAuth 2.0 Token Exchange: [RFC 8693](https://www.rfc-editor.org/rfc/rfc8693)
- OpenID AuthZEN Authorization API 1.0: [openid.net](https://openid.net/specs/authorization-api-1_0.html)
- W3C Trace Context: [w3.org](https://www.w3.org/TR/trace-context/)
