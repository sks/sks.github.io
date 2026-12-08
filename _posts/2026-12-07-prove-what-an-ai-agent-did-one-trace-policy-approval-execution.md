---
layout: post
title: "Proving What an AI Agent Did: One Trace From Policy Decision to Human Approval to Remote Execution"
date: 2026-12-07 09:00:00 -0800
mermaid: true
description: "AI agent governance has to answer four questions for every tool call: who asked, which policy allowed it, who approved it, and what ran where. A shared W3C trace ID ties the policy decision, the human approval and the remote execution into one auditable record."
tags: [ai-agents, governance, policy, audit, human-in-the-loop, opentelemetry]
permalink: /blog/prove-what-an-ai-agent-did-one-trace-policy-approval-execution/
faqs:
  - question: "What does AI agent governance need to record for each tool call?"
    answer: "Four things: who or what asked for the action, which policy allowed or denied it and why, who approved it if a human had to, and what actually ran and where. Each lives in a different system, so you also need one key that joins them. A shared trace ID does that."
  - question: "How do you link a human approval to the exact agent action it gated?"
    answer: "Store the approval with a reference to the policy decision that required it, and stamp both with the same trace ID. Inside long-running agent runs, use the trace of the request that started the run, not the run's own span, or the decision and the approval end up on different traces."
  - question: "How do you keep remote execution on the same audit record when the worker polls for tasks?"
    answer: "A polling worker never sees the original request's headers. Store the traceparent with the task when it is queued, return it in the poll response, and have the worker continue that trace when it runs the task and when it reports the result."
  - question: "Is a trace ID proof of who performed an agent action?"
    answer: "No. Callers control the traceparent header, so a trace ID is only a correlation key. The actor, the policy decision and the approver must be recorded in their own fields, taken from authenticated identities, not from the trace."
  - question: "Why use a standard like AuthZEN for agent policy decisions?"
    answer: "It lets your own gateway and any other gateway ask the same policy decision point with the same subject, action, resource and context shape. Policies are written once, every decision is recorded with the caller that asked, and a failure to decide is a deny."
---

At work I build parts of a control plane for AI agents. The interesting part isn't letting an agent call tools. It's being able to say, afterwards, *exactly* why a particular tool call was allowed to happen.

When an agent runs `db.migrate` against a production database, governance has to answer four questions about that one call:

1. **Who or what asked?** Which user, which agent, on whose behalf.
2. **Which policy allowed or denied it, and why?**
3. **Who approved it,** if a human had to?
4. **What actually ran, and where?**

Each answer lives in a different place. The policy engine knows the decision. The approval service knows who clicked approve. A remote worker on someone else's network knows what ran. An auditor, or you during an incident review, needs all four as one record, and needs to trust that they belong to the same action.

We use W3C trace context to tie them together. This post is about the governance problems that came up along the way. Tracing is the thread, not the subject.

**Key takeaways**

- **Record a policy decision for every tool call,** allowed or denied, with the caller that asked and the reason. A failure to decide is a deny.
- **Attach each human approval to the exact decision it gated,** using the trace of the *originating request*, not the agent run's own span.
- **Carry the trace into the task** so remote execution stays on the same record, even when the worker polls for work.
- **A trace ID is a correlation key, not proof of identity.** Actor, decision and approver keep their own fields, from authenticated sources.
- **One policy decision point for every gateway.** Same request shape, same policies, same audit trail.
{: .key-takeaways}

## One action, one record

Here is the path one tool call takes when it needs approval and runs remotely:

```mermaid
sequenceDiagram
    autonumber
    participant A as agent
    participant G as gateway
    participant P as policy decision point
    participant H as human approver
    participant Q as task queue
    participant W as remote worker
    A->>G: tool call db.migrate (trace T)
    G->>P: subject, action, resource, context
    P-->>G: deny: approval required (decision row, trace T)
    G->>H: approval request (approval row, trace T)
    H-->>G: approved, minutes later
    G->>Q: enqueue task with traceparent (trace T)
    W->>Q: poll for work
    Q-->>W: task + traceparent
    W->>W: run task, report result (execution row, trace T)
```

Every row written along the way carries the same `trace_id`: the decision, the approval, the task and the execution result. Ask "what happened for trace T" and you get the whole chain.

Getting there took four fixes. The easy parts were ordinary HTTP calls inside one trace. These were the places where the chain broke.

## 1. Record a decision for every tool call

The first rule is boring and easy to get wrong. Every tool call gets a decision record, including the ones that were allowed. Most systems log denials and stay silent about allows. Then the auditor's first question, "who let this happen?", has no answer.

A decision record holds what the policy saw and what it said:

```go
// Decision is the audit record of one policy evaluation for one tool call.
type Decision struct {
    ID            string
    Caller        string // which gateway or service asked
    SubjectID     string // authenticated agent or user
    OnBehalfOf    string // the human the agent acts for, if any
    Action        string
    ResourceID    string
    PolicyVersion string
    Allowed       bool
    Reason        string
    TraceStamp            // trace_id / span_id, filled in by a hook
}
```

Three details matter for governance:

- **Record the caller.** The same policy engine may be asked by several gateways. Knowing *which* one asked is part of the answer.
- **Record the policy version.** Policies change. "Allowed" is only meaningful next to the rules that allowed it.
- **Fail closed.** If evaluation errors or times out, the answer is deny, and the deny is recorded like any other decision:

```go
func (p *PolicyPoint) Decide(ctx context.Context, req EvalRequest) (Decision, error) {
    d, err := p.engine.Eval(ctx, req)
    if err != nil {
        d = req.deny("policy evaluation failed")
    }
    if err := p.decisions.Save(ctx, &d); err != nil {
        // No record, no action: an unrecorded allow is ungoverned.
        return req.deny("decision could not be recorded"), fmt.Errorf("record decision: %w", err)
    }
    return d, nil
}
```

The second branch is a choice. If the decision can't be written down, we treat the action as denied. An allow that nobody can find later is exactly what governance exists to prevent.

## 2. Attach approvals to the call they gated

Some decisions aren't allow or deny but "a human must approve this". The approval is then its own record: who approved, when, and what they saw. It must point at the exact decision it resolves, or an approval for one call could be read as covering another.

So an approval references its decision and shares its trace:

```go
type Approval struct {
    ID         string
    DecisionID string // the decision that required this approval
    ApproverID string // from the approver's authenticated session
    Status     string // pending, approved, rejected, expired
    TraceStamp
}
```

**Stamp the trace in one place.** Setting `trace_id` at each call site works until someone adds a new create path and forgets. We put it in a GORM `BeforeCreate` hook on a small embedded struct, so every audit table gets it the same way:

```go
type TraceStamp struct {
    TraceID *string `gorm:"type:char(32)" json:"trace_id,omitempty"`
    SpanID  *string `gorm:"type:char(16)" json:"span_id,omitempty"`
}

func (t *TraceStamp) BeforeCreate(tx *gorm.DB) error {
    if t.TraceID != nil {
        return nil
    }
    sc := originSpanContext(tx.Statement.Context)
    if !sc.IsValid() {
        return nil // untraced: stays NULL, omitted from JSON
    }
    tid, sid := sc.TraceID().String(), sc.SpanID().String()
    t.TraceID, t.SpanID = &tid, &sid
    return nil
}
```

**Use the originating request, not the agent run.** This was the subtle one. An agent run can outlive the request that started it by a long time, so it runs in the background with its own root span. The policy decision was made during the original request, on *that* trace. The approval is created later, inside the run, and would pick up the *run's* trace. Same action, two trace IDs, and the lookup that should return both returns one.

The fix is to remember the originating request's span context when the run starts, and prefer it when stamping:

```go
type originKey struct{}

// WithOrigin records the span context of the request that started a run.
// Call it once, before the run detaches from the request.
func WithOrigin(ctx context.Context) context.Context {
    return context.WithValue(ctx, originKey{}, trace.SpanContextFromContext(ctx))
}

func originSpanContext(ctx context.Context) trace.SpanContext {
    if sc, ok := ctx.Value(originKey{}).(trace.SpanContext); ok && sc.IsValid() {
        return sc
    }
    return trace.SpanContextFromContext(ctx)
}
```

Now a decision and the approval that resolved it share a `trace_id`, however long the agent waited in between.

## 3. Keep remote execution on the record

After approval, the action often runs on a remote worker, for example one inside a private network that can reach the database. These workers usually *poll* for tasks rather than accept inbound connections. That is good for security, since nothing needs to reach into their network. It is bad for the audit trail. The worker's request is "give me work", and it carries nothing from the request that created the task.

The fix is to make the task carry the trace. When the gateway queues the approved action, it stores the current `traceparent` and `tracestate` with the task:

```go
var traceContext = propagation.TraceContext{}

func (q *Queue) Enqueue(ctx context.Context, action ApprovedAction) (Task, error) {
    ctx, span := q.tracer.Start(ctx, "tasks.enqueue",
        trace.WithSpanKind(trace.SpanKindProducer))
    defer span.End()

    carrier := propagation.MapCarrier{}
    traceContext.Inject(ctx, carrier)

    t := Task{
        ID:          newTaskID(),
        DecisionID:  action.DecisionID,
        Payload:     action.Payload,
        TraceParent: nullIfEmpty(carrier.Get("traceparent")),
        TraceState:  nullIfEmpty(carrier.Get("tracestate")),
    }
    if err := q.db.WithContext(ctx).Create(&t).Error; err != nil {
        return Task{}, fmt.Errorf("insert task: %w", err)
    }
    return t, nil
}
```

The poll response returns those two fields. The worker continues the trace when it runs the task, and uses the same context when it reports the result back:

```go
func (w *Worker) execute(ctx context.Context, t PolledTask) error {
    // Drop the poll loop's own span; continue the task's trace instead.
    ctx = trace.ContextWithSpanContext(ctx, trace.SpanContext{})
    ctx = traceContext.Extract(ctx, propagation.MapCarrier{
        "traceparent": t.TraceParent,
        "tracestate":  t.TraceState,
    })

    ctx, span := w.tracer.Start(ctx, "task.execute",
        trace.WithSpanKind(trace.SpanKindConsumer))
    defer span.End()

    result := w.handler.Handle(ctx, t)
    return w.client.ReportResult(ctx, t.ID, result) // carries traceparent
}
```

The control plane stores the reported result, including which worker ran it, where, and with what outcome, as an execution row. The same hook stamps it with the same trace. That answers question four.

A few rules we settled on:

- **The task points at its decision.** The trace links rows for searching. The `DecisionID` foreign key is what says *this* execution was authorised by *that* decision.
- **Retries keep the first trace.** A task that is polled again after a lease expires returns the same `traceparent`, so both attempts show up under one action. That's correct: it is one approved action with two attempts.
- **Missing trace context never blocks execution.** Old workers ignore the new fields, and a malformed header just starts a new trace. The decision and approval are already recorded either way. The trace is for finding things, not for permission.
- **Forward trace context even when tracing is off.** A service that exports nothing must still pass `traceparent` on, or it breaks the chain for every system after it. Install the W3C propagator unconditionally.

## 4. A trace ID is not identity

It is tempting to treat the trace as the audit record itself. Don't. Any caller can send any `traceparent` it likes. A trace ID can tell you which rows *probably* belong together. It can't tell you who did something.

So governance facts never come from the trace:

- The **actor** comes from the authenticated token on the request.
- The **decision** comes from the policy engine, with its version.
- The **approver** comes from the approver's authenticated session.
- The **link** between approval and decision, and between execution and decision, is a foreign key, not a shared trace.

The trace ID joins all of these for search. The fields above are the evidence.

Two smaller consequences:

- **Validate trace IDs at the edge.** A lookup by trace takes exactly 32 lowercase hex characters, not all zeros. Anything else gets a 400, not an empty result.
- **Traces expire; audit rows don't.** Tracing backends sample and keep data for a limited time. The decision, approval and execution rows are the durable record. The `trace_id` column lets you join them long after the spans are gone.

## 5. Answering the auditor

With the pieces above, "show me everything that happened for this agent action" is one query per audit table, keyed by `trace_id`:

```sql
SELECT 'decision' AS kind, created_at, subject_id, action, allowed, reason
FROM decisions  WHERE trace_id = $1
UNION ALL
SELECT 'approval', created_at, approver_id, status, NULL, NULL
FROM approvals  WHERE trace_id = $1
UNION ALL
SELECT 'execution', created_at, worker_id, outcome, NULL, NULL
FROM executions WHERE trace_id = $1
ORDER BY created_at;
```

The result reads as a timeline: the agent asked, policy required approval, a named person approved, a named worker ran it, here is the outcome. If the spans are still retained, the same ID opens the full trace for timing and detail.

This lookup has to stay fast enough to use during an incident, so `trace_id` is indexed on each audit table. Build those indexes in the background on a large table, not in a startup migration. A migration that built an index on a large table once crash-looped our pods.

## 6. One policy decision point for every gateway

Agents don't only call tools through your gateway. There may be an API gateway in front, an MCP gateway, or another team's proxy. If each has its own rules, "which policy allowed this?" has several answers.

We exposed the same policy engine as a standard policy decision point (PDP) using the [OpenID AuthZEN Authorization API 1.0](https://openid.net/specs/authorization-api-1_0.html). Every gateway asks the same question in the same shape:

```json
{
  "subject":  { "type": "agent", "id": "agent-42",
                "properties": { "on_behalf_of": "user:alice" } },
  "action":   { "name": "tool.call" },
  "resource": { "type": "tool", "id": "db.migrate",
                "properties": { "environment": "production", "read_only": false } },
  "context":  { "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736" }
}
```

The answer is `{"decision": true}` or `false`, with an optional reason in `context`. Policies are written once against subject, action, resource and context. In Rego, a sketch:

```rego
package agent.tools

import rego.v1

default decision := {"allow": false, "reason": "no rule matched"}

decision := {"allow": true, "reason": "read-only tool"} if {
    input.action.name == "tool.call"
    input.resource.properties.read_only
}

decision := {"allow": false, "reason": "approval required"} if {
    input.action.name == "tool.call"
    not input.resource.properties.read_only
    input.resource.properties.environment == "production"
}
```

The default is deny. A tool that matches no rule is not callable. That is the right default for agents, which will try tools nobody expected.

Four rules for the PDP itself:

- **Fail closed.** Errors, timeouts and policy conflicts return `decision: false`, never an error a careless client might read as allow.
- **Record the caller on every decision.** The PDP knows which gateway asked. That goes into the decision row.
- **Bound the batch endpoint.** AuthZEN has a batch evaluation endpoint. Cap the number of evaluations per request and reject larger batches with a 400, so one caller can't make the PDP do unbounded work.
- **Same trace, same record.** The gateway's `trace_id` arrives in `context` and in the `traceparent` header, so an outside gateway's decision lands on the same timeline as everything else.

## Checklist

If your agents call tools that matter:

- [ ] **Record a decision for every tool call,** allowed or denied, with caller, subject, policy version and reason.
- [ ] **Fail closed,** including when the decision can't be recorded.
- [ ] **Link each approval to the decision it resolves** with a foreign key, and stamp both with the same trace.
- [ ] **Stamp trace IDs in one hook,** using the originating request's trace inside long agent runs.
- [ ] **Carry `traceparent` with queued tasks** so remote execution and its result stay on the record.
- [ ] **Never use the trace ID as evidence.** Actor, decision and approver come from authenticated sources.
- [ ] **Keep audit rows longer than traces,** and make "everything for this action" one query.
- [ ] **Use one PDP for every gateway,** with one request shape and default deny.

None of this is hard. Each item closes one gap where an auditor's question would otherwise get "we're not sure".
