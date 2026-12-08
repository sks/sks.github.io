---
layout: post
title: "One Trace Across a Job Queue: W3C Trace Context for Policy Decisions, Human Approvals and Polled Workers"
date: 2026-12-07 09:00:00 -0800
mermaid: true
description: "How to keep one OpenTelemetry trace from an API request, through policy checks and human approvals, to a remote worker that polls for tasks. Store traceparent with the task, stamp audit rows in one hook, build the trace_id index without blocking deploys, and pick histogram buckets your SLO can use."
tags: [observability, opentelemetry, go, postgres, ai-agents, sre]
permalink: /blog/one-trace-across-a-job-queue-w3c-trace-context/
faqs:
  - question: "How do you propagate W3C trace context to a worker that polls for tasks?"
    answer: "A polling worker never receives the original request, so it never sees the traceparent header. Store the enqueuing span's traceparent and tracestate on the task row, return them in the poll response, and have the worker extract them and start its execution span (SpanKind Consumer) as a child of the enqueue span."
  - question: "Should the worker's span be a child of the request span or the enqueue span?"
    answer: "The enqueue span. Then the trace shows the queue hop as its own step, and the gap between enqueue and execution is visible as queue time instead of being hidden inside the request span."
  - question: "Is a trace_id on an audit row proof of who did something?"
    answer: "No. Callers control the traceparent header, so a trace_id is a correlation key for finding related rows and spans. It is not identity or authorization evidence. Keep the actor, the decision and the timestamp in their own columns."
  - question: "Why not create the trace_id index in a database migration?"
    answer: "Migrations usually run before the service reports ready, often under a statement timeout. Building an index on a large table can take longer than that, so the migration fails, the pod restarts, and the same migration runs again. Build it in the background after startup with CREATE INDEX CONCURRENTLY instead."
  - question: "Why can't my latency SLO find a le=0.025 bucket?"
    answer: "The OpenTelemetry SDK's default histogram boundaries (0, 5, 10, 25, 50, ... 10000) were chosen for milliseconds. If you record seconds, the first useful boundary is 5 seconds, so no le=0.025 series exists. Set explicit boundaries on the instrument and test that a 1 ms sample lands at or below 0.025."
---

At work I spend a lot of time on an agent platform's control plane. One request there can do a lot. It gets checked against policy, waits for a human to approve it, and then turns into a task that a remote worker picks up and runs somewhere else.

When something goes wrong, the first question is always the same: *show me everything that happened for this request.* We use OpenTelemetry and W3C trace context, so in theory one `trace_id` answers that. In practice the trace kept breaking in the same few places.

This post is the list of those places and what fixed each one. None of it is specific to agents. It applies to any system where work crosses a job queue, a human pause, or an audit table.

**Key takeaways**

- **Polled workers get no headers.** Store `traceparent` with the task and hand it back in the poll response. Parent the worker span on the enqueue span, so the queue hop shows up.
- **Stamp audit rows in one place.** An ORM before-create hook means no code path can forget the `trace_id`. Inside long runs, use the *originating request's* trace, not the run's own span.
- **Build the lookup index after startup, not in a migration.** `CREATE INDEX CONCURRENTLY` in the background, one replica at a time, with a check for invalid leftovers.
- **Histogram buckets decide whether an SLO can be measured.** If there is no `le="0.025"` bucket, there is no "95% within 25 ms" SLO.
- **A `trace_id` is a correlation key, not proof of identity.** Callers choose it.
{: .key-takeaways}

## The shape of the problem

Here is the path one request takes:

```mermaid
sequenceDiagram
    autonumber
    participant C as client
    participant CP as control plane
    participant P as policy engine
    participant H as human approver
    participant DB as tasks table
    participant W as remote worker
    C->>CP: POST /runs (traceparent)
    CP->>P: evaluate(subject, action, resource)
    P-->>CP: decision: needs approval
    CP->>H: approval request
    H-->>CP: approved (minutes later)
    CP->>DB: insert task + traceparent of enqueue span
    W->>CP: poll for work (no request context)
    CP-->>W: task + traceparent + tracestate
    W->>W: start Consumer span as child of enqueue span
```

Steps 1 to 7 are easy to trace, because they are ordinary calls inside one process or across HTTP. Three things break it:

1. The worker in step 8 makes its *own* request. It has nothing to do with the client's request, so it carries no `traceparent` from it.
2. The approval in step 5 can arrive minutes later, on a different request, inside a long-running background run that has its own span.
3. Even when every row has a `trace_id`, finding rows by `trace_id` needs an index, and adding an index to a big table is how you break a deploy.

## 1. Polled workers get no headers

Trace propagation is built around requests. The caller injects `traceparent` into outgoing headers, and the callee extracts it. A worker that *pulls* tasks breaks this model. The request it makes is "give me work", and the response holds a task that was created by someone else, earlier.

The fix is to treat the task row as the carrier. When you enqueue, inject the current span context into a map and store it with the task:

```go
// Task is a unit of work waiting for a worker.
type Task struct {
    ID          string
    Payload     []byte
    TraceParent *string // W3C traceparent of the enqueue span, NULL if untraced
    TraceState  *string
}

var traceContext = propagation.TraceContext{}

func (q *Queue) Enqueue(ctx context.Context, payload []byte) (Task, error) {
    ctx, span := q.tracer.Start(ctx, "tasks.enqueue",
        trace.WithSpanKind(trace.SpanKindProducer))
    defer span.End()

    carrier := propagation.MapCarrier{}
    traceContext.Inject(ctx, carrier) // no-op when ctx has no valid span

    t := Task{
        ID:          newTaskID(),
        Payload:     payload,
        TraceParent: nullIfEmpty(carrier.Get("traceparent")),
        TraceState:  nullIfEmpty(carrier.Get("tracestate")),
    }
    if err := q.db.WithContext(ctx).Create(&t).Error; err != nil {
        return Task{}, fmt.Errorf("insert task: %w", err)
    }
    return t, nil
}
```

The poll response carries the two fields. They are optional, so an old worker that doesn't know about them ignores them:

```go
type PolledTask struct {
    ID          string          `json:"id"`
    Payload     json.RawMessage `json:"payload"`
    TraceParent string          `json:"traceparent,omitempty"`
    TraceState  string          `json:"tracestate,omitempty"`
}
```

On the worker, extract them and start the execution span as a child:

```go
func (w *Worker) execute(ctx context.Context, t PolledTask) error {
    // Drop the poll loop's own span so it doesn't become the parent.
    ctx = trace.ContextWithSpanContext(ctx, trace.SpanContext{})
    ctx = w.restoreTrace(ctx, t)

    ctx, span := w.tracer.Start(ctx, "task.execute",
        trace.WithSpanKind(trace.SpanKindConsumer),
        trace.WithAttributes(attribute.String("task.id", t.ID)))
    defer span.End()

    return w.handler.Handle(ctx, t)
}

func (w *Worker) restoreTrace(ctx context.Context, t PolledTask) context.Context {
    if t.TraceParent == "" {
        w.countRestore(ctx, "absent")
        return ctx
    }
    carrier := propagation.MapCarrier{
        "traceparent": t.TraceParent,
        "tracestate":  t.TraceState,
    }
    restored := traceContext.Extract(ctx, carrier)
    if !trace.SpanContextFromContext(restored).IsValid() {
        w.countRestore(ctx, "invalid")
        return ctx // start a new root rather than fail the task
    }
    w.countRestore(ctx, "restored")
    return restored
}
```

A few decisions here were less obvious than they look.

**Parent on the enqueue span, not the request span.** We could have stored the request's span context instead. Then the worker span would sit directly under the HTTP handler, and the time the task spent waiting in the queue would disappear into a gap. With the enqueue span as parent, the trace shows *request → enqueue → (queue wait) → execute*. When someone asks "why did this take four minutes", the answer is usually right there in that gap.

**Re-polls and retries keep the first trace.** If a worker's lease expires and the task is polled again, it returns the same stored `traceparent`, so both attempts appear under the same parent. That is what you want: two attempts at one piece of work. Retried client calls are subtler. If a retry uses an idempotency key and gets the *existing* task back, the task keeps the first request's trace. The retry has its own trace, so log the task ID on it. That way you can still move from the retry to the work.

**Count the outcomes, and alert on the right one.** The worker counts each restore as `restored`, `absent` or `invalid`:

- `absent` is normal. Untraced callers, tasks enqueued before the change, and new workers talking to an old server all produce it.
- `invalid` means something stored or sent a malformed header. That is a bug, so it is what we alert on.

Alerting on `absent` would page you through every rolling deploy.

**Install the propagator even when export is off.** A common setup skips all of OpenTelemetry when no exporter is configured. That also leaves the global propagator as a no-op. Then inbound `traceparent` headers are ignored, and outbound calls don't carry them. A service that doesn't export anything still breaks the trace for every service downstream that does. Set the propagator first and unconditionally:

```go
func setupTelemetry(ctx context.Context, cfg TelemetryConfig) (func(context.Context) error, error) {
    // Always, so we read inbound context and forward it on outbound calls.
    otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(
        propagation.TraceContext{}, propagation.Baggage{}))

    if !cfg.ExportEnabled {
        return func(context.Context) error { return nil }, nil
    }
    // ... exporter and TracerProvider setup ...
}
```

With the default no-op tracer, a started span just carries its parent's span context. So the `trace_id` still flows through to outbound calls, even though nothing is recorded locally.

**Rollout order doesn't matter.** An old worker against a new server ignores the extra JSON fields. A new worker against an old server sees no fields and counts `absent`. Neither case fails a task.

## 2. Stamp audit rows in one place

Approvals and policy decisions are audit records. Each row says who decided what, when. We wanted each one to also say *which trace it belongs to*, so you can go from an approval row straight to the spans around it.

Setting `TraceID` at each call site works until someone adds a new create path and forgets. So it lives in a GORM `BeforeCreate` hook instead, where no create path can skip it:

```go
type Approval struct {
    ID       uint
    TaskID   string
    Decision string
    TraceID  *string `gorm:"type:char(32)" json:"trace_id,omitempty"`
    SpanID   *string `gorm:"type:char(16)" json:"span_id,omitempty"`
}

func (a *Approval) BeforeCreate(tx *gorm.DB) error {
    if a.TraceID != nil {
        return nil // caller set it explicitly
    }
    sc := originSpanContext(tx.Statement.Context)
    if !sc.IsValid() {
        return nil // untraced: store NULL, omit from JSON
    }
    tid, sid := sc.TraceID().String(), sc.SpanID().String()
    a.TraceID, a.SpanID = &tid, &sid
    return nil
}
```

The hook reads the context passed to `db.WithContext(ctx)`, so it is only as good as that context. That is where the second problem shows up.

**Long runs have their own spans.** An agent run can outlive the request that started it by a long time. So it runs in the background with its own root span, linked to the request rather than nested under it. Anything created inside the run, including the approval it waits for, sees the *run's* trace. The policy decision made during the original request sees the *request's* trace. Now the decision and the approval for the same action have different `trace_id`s, and the lookup that should return both returns one.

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

Now decisions and approvals for one request share a `trace_id`, however long the run takes in between.

Two smaller rules:

- **Untraced rows store NULL, not an empty string or all zeros.** With `omitempty` on a pointer the field disappears from JSON, so API clients never see a fake ID. It also matters for the index below.
- **A `trace_id` is not identity.** Any caller can send any `traceparent` they like. Use it to *find* related records, never to decide who did something. The actor, the decision and the timestamp keep their own columns, and those are the audit evidence.

## 3. Look up by trace without blocking deploys

Once rows carry `trace_id`, people want `GET /approvals?trace_id=...`. On a large table that needs an index. The obvious place for it is a migration, and that is the wrong place.

Migrations usually run during startup, before the service reports ready, often under a statement timeout. Building an index on a large table can take longer than that timeout. The migration fails, the pod restarts, the migration runs again, and you have a crash loop. I've seen exactly that: a migration that built an index on a large table crash-looped pods.

So the index is built in the background, after the server is up:

```mermaid
flowchart TD
    S["server ready"] --> L{"pg_try_advisory_lock"}
    L -- "not acquired" --> X["another replica is building: return"]
    L -- "acquired" --> T["SET statement_timeout = 0"]
    T --> V{"index exists?"}
    V -- "valid" --> D["done"]
    V -- "INVALID (interrupted build)" --> DR["DROP INDEX CONCURRENTLY"]
    DR --> B["CREATE INDEX CONCURRENTLY"]
    V -- "missing" --> B
    B --> D
    D --> R["RESET statement_timeout, unlock"]
```

```go
const (
    traceIndex   = "approvals_trace_id_idx"
    traceLockKey = 7_311_001 // any stable int64, the same on every replica
)

func (b *IndexBuilder) Run(ctx context.Context) error {
    // Advisory locks and SET are per session, so pin one connection.
    conn, err := b.db.Conn(ctx)
    if err != nil {
        return fmt.Errorf("pin connection: %w", err)
    }
    defer conn.Close()

    var locked bool
    if err := conn.QueryRowContext(ctx,
        `SELECT pg_try_advisory_lock($1)`, traceLockKey).Scan(&locked); err != nil {
        return fmt.Errorf("try advisory lock: %w", err)
    }
    if !locked {
        return nil // another replica owns the build
    }
    cleanup := context.WithoutCancel(ctx)
    defer conn.ExecContext(cleanup, `SELECT pg_advisory_unlock($1)`, traceLockKey)

    // The pool sets a statement timeout for normal queries. This connection
    // goes back to the pool afterwards, so put it back the way we found it.
    if _, err := conn.ExecContext(ctx, `SET statement_timeout = 0`); err != nil {
        return fmt.Errorf("disable statement timeout: %w", err)
    }
    defer conn.ExecContext(cleanup, `RESET statement_timeout`)

    var valid bool
    err = conn.QueryRowContext(ctx,
        `SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass($1)`,
        traceIndex).Scan(&valid)
    switch {
    case err == nil && valid:
        return nil
    case err == nil: // left INVALID by an interrupted concurrent build
        if _, err := conn.ExecContext(ctx,
            `DROP INDEX CONCURRENTLY IF EXISTS `+traceIndex); err != nil {
            return fmt.Errorf("drop invalid index: %w", err)
        }
    case !errors.Is(err, sql.ErrNoRows):
        return fmt.Errorf("check index: %w", err)
    }

    if _, err := conn.ExecContext(ctx, `CREATE INDEX CONCURRENTLY IF NOT EXISTS `+
        traceIndex+` ON approvals (trace_id) WHERE trace_id IS NOT NULL`); err != nil {
        return fmt.Errorf("build index: %w", err)
    }
    return nil
}
```

Each piece is there for a reason:

- **`CONCURRENTLY`** lets reads and writes continue during the build. It can't run inside a transaction, so the builder doesn't use one.
- **The advisory lock** means one replica builds and the others return straight away. If the pod dies, its session ends and Postgres releases the lock. Note that session-level locks need a real session: they don't work through a pooler in transaction mode.
- **The `indisvalid` check** matters because `CREATE INDEX CONCURRENTLY IF NOT EXISTS` sees an index left INVALID by an interrupted build, decides it already exists, and does nothing. You'd have an index Postgres never uses, forever. Only check validity while holding the lock: a build that is still running on another replica looks INVALID too.
- **Partial index (`WHERE trace_id IS NOT NULL`).** Untraced rows are NULL, so they stay out of the index and it stays small.
- **Resetting the timeout** matters because `*sql.Conn` goes back to the pool. Without the reset, some random later query runs with no timeout.

**Don't make lookups wait for the index.** It's tempting to return "not ready" or an empty list until the build finishes. Don't. An empty answer reads as "there are no approvals for this trace", which is wrong and worse than a slow answer. Until the index is ready, the query does a sequential scan. That is slow but correct.

**Validate the ID strictly.** A `trace_id` is 32 lowercase hex characters and must not be all zeros. Trim and lowercase the input first, then reject anything else with `400 Bad Request`. Don't run a scan for garbage input. The OpenTelemetry API already has the check:

```go
func parseTraceID(raw string) (trace.TraceID, error) {
    id, err := trace.TraceIDFromHex(strings.ToLower(strings.TrimSpace(raw)))
    if err != nil { // wrong length, non-hex, or all zeros
        return trace.TraceID{}, fmt.Errorf("invalid trace_id: %w", err)
    }
    return id, nil
}
```

### What the index buys

I measured the lookup against synthetic data on Postgres 16, median of six runs:

| Rows | Without index | With partial index |
|---|---|---|
| 100k | 13.7 ms (seq scan) | 0.68 ms (index scan) |
| 1M | 94.9 ms (parallel seq scan) | 0.64 ms (index scan) |

The indexed lookup stays flat as the table grows. Go-side allocations per lookup were unchanged, as you'd expect: the index changes the query plan, not the result.

## 4. Histogram buckets decide whether an SLO is measurable

The policy check sits on the hot path of every request, so we wanted an SLO on it: *95% of decisions within 25 ms.* We already recorded a latency histogram. When we wrote the SLO query, there was no `le="0.025"` series to query.

The cause was the default buckets. The OpenTelemetry SDK's default explicit boundaries are `0, 5, 10, 25, 50, 75, 100, 250, 500, 750, 1000, 2500, 5000, 7500, 10000`. Those were chosen for milliseconds. We recorded seconds, as the Prometheus naming convention asks, so our first real boundary was **5 seconds**. Every policy decision landed in the first bucket. The histogram was technically correct and useless.

Set explicit boundaries on the instrument:

```go
var decisionBounds = []float64{
    0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5,
}

func newDecisionHistogram(m metric.Meter) (metric.Float64Histogram, error) {
    return m.Float64Histogram("policy.decision.duration",
        metric.WithUnit("s"),
        metric.WithExplicitBucketBoundaries(decisionBounds...))
}
```

The SLO then reads directly from the bucket that matches the threshold:

```promql
sum(rate(policy_decision_duration_seconds_bucket{le="0.025"}[5m]))
/
sum(rate(policy_decision_duration_seconds_count[5m]))
```

A test keeps it that way. Someone will "tidy up" the boundaries one day. The test uses the SDK's `ManualReader`, so no exporter or collector is needed:

```go
func TestDecisionHistogramResolvesSLOThreshold(t *testing.T) {
    ctx := context.Background()
    reader := sdkmetric.NewManualReader()
    mp := sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader))

    h, err := newDecisionHistogram(mp.Meter("test"))
    if err != nil {
        t.Fatal(err)
    }
    h.Record(ctx, 0.001) // 1 ms: inside the SLO
    h.Record(ctx, 0.095) // 95 ms: outside it

    var rm metricdata.ResourceMetrics
    if err := reader.Collect(ctx, &rm); err != nil {
        t.Fatal(err)
    }
    dp := rm.ScopeMetrics[0].Metrics[0].Data.(metricdata.Histogram[float64]).DataPoints[0]

    i := slices.Index(dp.Bounds, 0.025)
    if i < 0 {
        t.Fatalf("no 0.025 boundary in %v", dp.Bounds)
    }
    var atOrBelow uint64
    for _, c := range dp.BucketCounts[:i+1] {
        atOrBelow += c
    }
    if atOrBelow != 1 || dp.Count != 2 {
        t.Fatalf("want 1 of 2 samples <= 25ms, got %d of %d", atOrBelow, dp.Count)
    }
}
```

The general lesson: **write the SLO before you choose the buckets.** Every threshold an SLO or alert uses should be an exact bucket boundary. Otherwise you end up estimating from interpolation between two buckets that may be far apart.

## A short note on the policy engine itself

With decisions traced and stamped, it was cheap to expose the same policy engine through a standard interface, the [OpenID AuthZEN Authorization API 1.0](https://openid.net/specs/authorization-api-1_0.html). It acts as a policy decision point (PDP), so other services can ask it directly instead of copying its rules.

The request shape is small: a `subject`, an `action`, a `resource` and an optional `context`. The answer is `{"decision": true}` or `false`. There is a single evaluation endpoint and a batch endpoint that takes many evaluations with shared defaults.

Two rules mattered more than the protocol:

- **Fail closed.** Any error or timeout returns `decision: false`, never an error that a careless client might treat as "allow".
- **Bound the batch.** Cap the number of evaluations per batch request and reject anything larger with a 400. One request shouldn't be able to make the PDP do unbounded work.

These decisions are stamped by the same hook, so an outside call to the PDP shows up in the same trace as everything else.

## Checklist

If work in your system crosses a queue, a human pause, or an audit table:

- [ ] **Store `traceparent`/`tracestate` with every queued task** and return them to whoever picks it up.
- [ ] **Parent the consumer span on the enqueue span** so queue time is visible.
- [ ] **Count restored / absent / invalid.** Alert on invalid only.
- [ ] **Install the W3C propagator unconditionally,** even with export off.
- [ ] **Stamp `trace_id` in a create hook,** using the originating request's trace inside long runs. NULL when untraced.
- [ ] **Treat `trace_id` as a search key,** never as evidence of who did something.
- [ ] **Build lookup indexes after startup** with `CONCURRENTLY`, an advisory lock, and an `indisvalid` check. Never in a startup migration on a big table.
- [ ] **Return 400 for malformed IDs** and a slow answer, not an empty one, while the index builds.
- [ ] **Make every SLO threshold an exact histogram boundary,** and test it.

None of this is hard. Each item is a small piece of plumbing, and each missing one breaks the trace at exactly the step you need during an incident.
