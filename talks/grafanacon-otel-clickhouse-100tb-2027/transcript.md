# Spoken Presentation Script — Talk F: 100 TB/Day Observability with Grafana Scenes, OpenTelemetry & ClickHouse CAS

**Title:** *100 TB/Day Observability for Humans and AI Agents: Grafana Scenes, OpenTelemetry Span Logs, `TYPE text` Skipping Indexes, and ClickHouse Content-Addressed S3 at $0.0015/GB*  
**Slide numbers match [`deck.md`](./deck.md) / [`exports/deck.pdf`](./exports/deck.pdf) (16 slides).**

---

**Slide 1 — Title Slide**

Hello everyone. I’m Sabith K Soopy, Founding Principal Engineer at StackGen.

Today we’re going to walk through the architecture, query optimizations, and real bottom-up economics of an open-source observability stack built on **Grafana Scenes**, **OpenTelemetry**, and **ClickHouse Content-Addressed S3**—designed to serve both human on-call engineers and autonomous SRE AI agents at thirty to a hundred terabytes a day for **$0.0015 to $0.0028 per gigabyte**.

---

**Slide 2 — Two Consumers Now Query Your Observability Stack at 3 AM**

If you are designing an observability platform in 2027, you no longer have a single consumer. When an alert fires at 3 AM, two very different clients hit your backend simultaneously:

On the left, **Human On-Call Engineers** navigating interactive **Grafana Scenes** apps and dashboards. They need sub-second log volume histograms, facet drill-downs, free-text search that doesn't stall for forty seconds on a full-column `ILIKE` scan, and one-click trace-to-log correlation.
On the right, **Autonomous SRE AI Agents** querying metrics, logs, and traces over the **Model Context Protocol (MCP)**. They emit their own multi-step session traces (`plan → gather → present`), track per-tool token and dollar budgets, and fail catastrophically if a three-hundred-kilobyte query response is silently truncated.

---

**Slide 3 — Diagram: Dual-Sink Telemetry Architecture**

This diagram shows how we unify both worlds: service RED metrics and agent token/loop counters flow into Prometheus and Grafana panels, while OpenTelemetry session traces and high-volume structured logs flow into ClickHouse.

---

**Slide 4 — Part 1: Instrumenting AI Agents Alongside Microservices (OTel)**

Building on our August 2026 article on the **Official CNCF Blog**—*"You Can't Debug What You Can't See: Observability for AI Agents"*—we enforce three telemetry contracts across microservices and AI agents:

First, the **Cardinality Rule**: golden counters and token/cost budgets in Prometheus may carry `agent_name`, `tool_name`, and `stage` labels—**never `session_id`**. Putting unique conversation UUIDs into Prometheus labels triggers an instant series-cardinality explosion.
Second, **Procedure Spans (`plan → gather → present`)**: instead of one monolithic HTTP span, agents emit nested OpenTelemetry spans for planning, tool gathering, and evidence presentation, propagating W3C `traceparent` headers on every outbound MCP and gateway hop.
Third, **Unified Trace-to-Log IDs**: every structured log line stamps the 32-character OpenTelemetry hex `trace_id`—never an isolated web-framework `RequestID`—so clicking a span in Grafana joins directly to `otel_logs` in ClickHouse.

---

**Slide 5 — Which Observability Tools Do AI Agents Actually Call?**

When we analyzed thousands of production agent tool calls against Grafana, Prometheus, and ClickHouse, we discovered a sharp divide between **tools designed for human eyeballs** and **tools agents actually succeed with**:
- Agents drown when a tool dumps five thousand raw log lines into the prompt.
- Agents succeed when MCP observability tools return a **golden-signal summary first** (error-rate delta, latency p95/p99, and top-5 anomalous attribute values), automatically adapt the **time rollup grain** to the query window (10-second buckets for a 15-minute spike; 1-hour buckets for a 7-day baseline comparison), and use **Opaque Cursor Spill Paging (`spill_id` + `⟦ccr:sha256⟧`)** so tail series are never dropped.

---

**Slide 6 — Diagram: Observability Tools Agents Actually Call**

Shaping the tool boundary around golden-signal summaries and cursor paging cut agent retry loops by over ninety percent.

---

**Slide 7 — Part 2: Ingesting 30–100 TB/Day via ClickHouse `S3Queue` Without an API Storm**

Now let’s look at the ingestion pipeline underneath.
At thirty to a hundred terabytes a day (`3.04 PB/month`), pushing direct HTTP `INSERT`s from thousands of OpenTelemetry Collectors straight into ClickHouse writers risks connection-pool contention and `Too many parts` errors during traffic spikes.

Instead, OTel Collectors flush compressed batches to an S3 staging bucket, and ClickHouse **`S3Queue`** workers pull and ingest them asynchronously.
When our initial `S3Queue` rollout triggered a **16.8-million-request S3 API storm**, we implemented four fixes—including three upstream C++ patches we contributed to `ClickHouse/ClickHouse` (`PRs #131832`, `#131834`, and `#131835`):
1. Batch collector flushes into `10–50 MB` compressed files.
2. Move `S3Queue` and `AzureQueue` streaming tasks onto a dedicated `MessageBrokerSchedulePool` (`#131832`).
3. Add `idle_unregister_threshold_ms` to stop idle Keeper metadata churn (`#131834`).
4. Set `perform_ttl_move_on_insert = false` so hot inserts land on the writer’s local NVMe SSD and compact into `~1 GiB` wide ZSTD parts before ever touching cold S3!

---

**Slide 8 — Diagram: Five Fixes That Stopped the S3 API Storm**

Those changes collapsed S3 Tier-1 `PUT` and `LIST` request costs from thousands of dollars a month down to under twenty dollars a day.

---

**Slide 9 — Part 3: Sub-Second Grafana Scenes LogExplorer with ClickHouse `TYPE text` Indexes**

On the query side, we authored over a hundred and twenty pull requests building our **Grafana Scenes LogExplorer** plugin for ClickHouse.
Every engineer who uses Grafana over ClickHouse logs asks the same question: *"Can we get sub-second inverted full-text search on log bodies (`INDEX ... TYPE text`) like ClickHouse’s ClickStack reference docs without running a separate Elasticsearch cluster?"*

When we deployed ClickStack’s reference DDL onto production ClickHouse LTS builds (`25.7` through `26.8`), it failed immediately with **three undocumented error codes**—and here is the exact Rosetta Stone to fix all three:
1. `SET enable_full_text_index = 1` throws **`Code: 115 UNKNOWN_SETTING`** on LTS builds (it was renamed in `26.10+`). Use **`SET allow_experimental_full_text_index = 1`** in both your `--multiquery` migration session and the Grafana query user’s `SETTINGS PROFILE` (otherwise DDL fails with `Code: 344`).
2. `TYPE text(tokenizer = 'splitByNonAlpha')` throws **`Code: 80 INCORRECT_QUERY`**. On LTS builds, the accepted tokenizers are `'default'`, `'ngram'`, `'split'`, and `'no_op'`. Use **`TYPE text(tokenizer = 'split') GRANULARITY 1`**—it splits on non-alphanumeric boundaries identically!
3. `WHERE hasAllTokens(body, ['connection', 'failed'])` throws **`Code: 46 UNKNOWN_FUNCTION`**. Have your Go query builder rewrite multi-word searches into conjunctions: **`hasToken(lower(body), 'connection') AND hasToken(lower(body), 'failed')`**.

---

**Slide 10 — Diagram: ClickHouse `TYPE text` Index & Altinity `Hybrid` Iceberg Engine**

On the left, the verified zero-downtime `ALTER TABLE ... ADD INDEX ... MATERIALIZE INDEX` contract. On the right, Altinity’s `Hybrid` Table Engine bridging hot `ReplicatedMergeTree` and cold Apache Iceberg.

---

**Slide 11 — Proving the Inverted Index Fires (`EXPLAIN indexes = 1`)**

Never ship a ClickHouse skipping index without checking `EXPLAIN indexes = 1`.
Here is the live query plan from our Grafana Scenes backend searching for `"connection failed"` over the last hour:
- The primary key (`timestamp`) narrows `940` granules down to `128`.
- Then `idx_body_text` (`TYPE text GRANULARITY 1`) skips `125` of those `128` granules—reading only the **3 granules** ($2.4\%$) containing both tokens!

And when compliance requires 90-to-365-day retention in open lakehouse formats, **Altinity’s `Hybrid` Table Engine** pairs hot `ReplicatedMergeTree` with cold **Apache Iceberg (`Parquet` on S3)** using explicit boolean time-watermark predicates—so 15-minute Grafana dashboard queries prune cold Iceberg segments at query-planning time with zero S3 metadata tax.

---

**Slide 12 — Part 4: Cutting 100 TB/Day Storage from $49.9k/mo to $4.99k/mo (`chinit` + CAS)**

Finally, how do we get the total storage and compute cost of a hundred-terabyte-a-day (`3.04 PB/month`) observability cluster down to **$0.0015 per gigabyte**?

Three architectural levers:
1. **Content-Addressed Storage (`CAS`, Altinity Antalya 26.8 LTS):** Standard S3-tiered `ReplicatedMergeTree` uploads `R×` duplicate copies of cold data to S3 (`$49,934/mo` across 10 replicas at 33-day retention). CAS hashes aged wide parts with `XXH3-128` and stores **one shared `1×` copy** in S3 (`$4,993/mo`—saving **$44,941/month**). Replicas attach cold parts in **2.4 seconds** via zero-byte `CA_RELINK_COOKIE` pointers.
2. **100% `*gd` Graviton Spot Readers + `1.8 GB/s` Local NVMe Cache:** Our Spot query readers use bundled local NVMe SSDs (`1.8 GB/s` sequential read—**13× faster** than `gp3` EBS at **$0 extra EBS cost**) as a lazy `SLRU` byte-range cache for cold S3 columns.
3. **Open-Source `chinit` (`github.com/stackgenhq/chinit`, Apache-2.0):** Embeds `Altinity/clickhouse-operator`’s Go configuration engine (`pkg/chop`, upstream **PR #2160/#2161**) into a single static binary on cloud VMs—giving 100% of VM RAM to ClickHouse without a Kubernetes control plane.

---

**Slide 13 — Diagram: 81.86 TB/Day Live Spot Chaos Benchmark**

We validated this under live chaos: firing an `81.86 TB/day` (`466,820 rec/s`) burst across 100% Spot writers and 100% NVMe Spot readers through 6 live AWS Spot reclaims. All 6/6 replicas converged to **334,739,767 exact rows** with zero data loss and zero cold-reader query blackholes.

---

**Slide 14 — Verified 100 TB/Day & 30.4 TB/Day Soak Economics**

And in a continuous 12-hour `30.4 TB/day` soak (`5.97 billion` rows, `11.8 TB` raw NDJSON), total bottom-up AWS spend was **$33.90 Spot-blended—or $0.0029 per raw gigabyte** (and we contributed four upstream C++ patches, `Altinity/ClickHouse#2916–#2920`, to eliminate idle CAS garbage-collection S3 churn).

At 100 TB/day (`3.04 PB/month`), the all-in cluster costs **$4,704/month ($0.0015/GB)** at 7-day retention and **$8,638/month ($0.0028/GB)** at 33-day retention.

---

**Slide 15 — Five Takeaways for Your Observability Platform**

To wrap up, five takeaways you can use Monday:
1. Design for dual consumers (Grafana Scenes humans + MCP AI agents)—keep `session_id` out of Prometheus labels and stamp 32-char OTel `trace_id` on every log row.
2. Use `TYPE text(tokenizer = 'split') GRANULARITY 1` + ANDed `hasToken(lower(body), ...)` predicates for sub-second free-text log search on ClickHouse LTS (verified with `EXPLAIN indexes = 1`).
3. Buffer OTel bursts through `S3Queue` and compact `~1 GiB` wide parts on local NVMe before aging to S3.
4. Combine `1×` S3 CAS with 100% Spot NVMe readers (`1.8 GB/s`) to hit `$0.0015–$0.0028/GB`.
5. Boot the entire 3-node ClickHouse + Keeper + OpenTelemetry Collector stack on your laptop in 60 seconds using `github.com/stackgenhq/chinit` (`cd deploy/compose && docker compose up -d`).

---

**Slide 16 — Thank You & Open-Source Links**

All code, benchmarks, upstream C++ and Go PRs, and our 158 engineering monographs are live at `github.com/stackgenhq/chinit` and `productionnotes.dev`. Thank you, and I’d love to take your questions!
