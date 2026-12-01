---
marp: true
theme: production-notes
title: "100 TB/Day Observability for Humans and AI Agents: Grafana Scenes, OpenTelemetry & ClickHouse CAS"
description: "100 TB/Day Observability for Humans and AI Agents: Grafana Scenes, OpenTelemetry Span Logs, and ClickHouse Content-Addressed S3 at $0.0015/GB — GrafanaCON 2027 / KCD Texas / DevOpsDays"
size: 16:9
paginate: true
footer: 'Sabith K Soopy · productionnotes.dev · cncf.io/blog · github.com/stackgenhq/chinit'
---

<!-- _class: title-slide -->

# 100 TB/Day Observability for Humans and AI Agents

## Grafana Scenes, OpenTelemetry Span Logs, `TYPE text` Skipping Indexes, and ClickHouse Content-Addressed S3 at $0.0015/GB

Sabith K Soopy · Founding Principal Engineer, StackGen  
GrafanaCON 2027 · KCD Texas · DevOpsDays 2027

<!-- SPEAKER 0:45 — Open with the dual-consumer shift: your observability stack now serves both human on-call engineers in Grafana AND autonomous AI agents via MCP -->

---

## Two Consumers Now Query Your Observability Stack at 3 AM

Building an observability platform in 2027 means serving **two very different consumers** at **30–100 TB/day (`3.04 PB/month`)**:

<div class="columns">

<div>

### 1. Human On-Call Engineers

- Interactive **Grafana Scenes** LogExplorer & dashboards
- Need sub-second histograms, facet drill-downs, and 1-click **Trace → Log** correlation
- Hate waiting 40s for full-column `ILIKE '%timeout%'` scans

</div>

<div>

### 2. Autonomous SRE Agents (via MCP)

- Query Prometheus, Loki, and ClickHouse over **Model Context Protocol (MCP)**
- Emit high-cardinality session traces (`plan → gather → present`), tool costs ($), and token budgets
- Break when `345 KB` query responses truncate silently!

</div>

</div>

<!-- SPEAKER 1:05 — Contrast what humans in Grafana Scenes need vs what AI agents over MCP need from the exact same 100 TB/day backend -->

---

![w:900](../../assets/images/diagrams/june-operations/telemetry-views.svg)

<!-- SPEAKER 0:45 — Dual-sink telemetry view: service RED metrics vs LLM/agent session span trees and high-volume logs -->

---

## Part 1: Instrumenting AI Agents Alongside Microservices (OTel)

Building on our August 2026 **Official CNCF Blog** feature (*"You Can't Debug What You Can't See — Observability for AI Agents"*):

| Telemetry Signal | Where It Goes | Cardinality & Correlation Contract |
|------------------|---------------|------------------------------------|
| **Golden Counters & Token Budgets** | Prometheus / Grafana Mimir | Labels: `agent_name`, `tool_name`, `stage` (**NEVER `session_id` in Prometheus labels!**) |
| **Session Procedure Spans** | OpenTelemetry (`OTLP`) → ClickHouse / Langfuse | Hierarchical `plan → gather → present` spans with W3C `traceparent` on every MCP hop |
| **Structured Logs & Tool Payloads** | `S3Queue` → ClickHouse (`otel_logs`, `opentelemetry_span_log`) | Log `trace_id` = 32-char OTel hex (never HTTP middleware `RequestID`!) |

If your logs and traces use different IDs, you don't have correlation — you have hope.

<!-- SPEAKER 1:05 — Emphasize the cardinality rule (never put session_id in Prometheus labels) and W3C traceparent correlation -->

---

## Which Observability Tools Do AI Agents Actually Call?

When we analyzed production agent investigation traces, we found a sharp gap between **tools built for humans** and **tools agents use well**:

- **Agents drown in unaggregated raw log dumps:** Returning 5,000 raw log lines blows up the context window
- **What works for MCP observability tools:**
  1. **Golden-signal summary first:** Return error-rate deltas, latency p95/p99, and top-5 anomalous attribute values before raw lines
  2. **Adaptive rollup grain:** Fine 10s–1m buckets for 15-minute spikes; 1h buckets for 7-day baseline comparisons
  3. **Opaque Cursor Spill Paging (`spill_id` + `⟦ccr:sha256⟧`):** Never drop tail series with `"omitted content not recoverable"`

<!-- SPEAKER 1:00 — Share empirical findings from /blog/observability-tools-agents-actually-call/ -->

---

![w:900](../../assets/images/diagrams/sept/tool-choice.svg)

<!-- SPEAKER 0:40 — Diagram of which observability tools agents actually call and succeed with -->

---

## Part 2: Ingesting 30–100 TB/Day via ClickHouse `S3Queue` Without an API Storm

Why put **Amazon S3 + ClickHouse `S3Queue`** between OpenTelemetry Collectors and ClickHouse writers?

- **Decouples bursty ingestion from database locks:** OTel collectors flush compressed batches to S3 staging; ClickHouse `S3Queue` workers pull asynchronously
- **How we stopped a 16.8M-request S3 API storm:**
  1. Batch OTel/FluentBit flushes into larger objects (`10–50 MB` compressed)
  2. Offload `S3Queue`/`AzureQueue` streaming tasks to `MessageBrokerSchedulePool` (**upstream `ClickHouse/ClickHouse#131832`**)
  3. Add `idle_unregister_threshold_ms` to stop idle Keeper churn (**upstream `ClickHouse/ClickHouse#131834`**)
  4. Keep hot inserts on local NVMe (`perform_ttl_move_on_insert = false`) so background merges compact `~1 GiB` wide parts before touching cold S3!

<!-- SPEAKER 1:10 — Highlight how our S3Queue optimizations led directly to 3 upstream C++ PRs in ClickHouse/ClickHouse (#131832–#131835) -->

---

![w:920](../../assets/images/diagrams/clickhouse/s3-api-storm-five-fixes.svg)

<!-- SPEAKER 0:45 — Walk the 5 fixes that stopped the S3 API storm -->

---

## Part 3: Sub-Second Grafana Scenes LogExplorer with ClickHouse `TYPE text` Indexes

How do we power a fast **Grafana Scenes LogExplorer** (`124` PRs in `grafana-logexplorer-app`) over billions of `otel_logs` rows without an Elasticsearch cluster?

We adopted ClickHouse's inverted full-text data-skipping index (`INDEX ... TYPE text`) — and hit **three undocumented production traps** on LTS builds (`25.7`–`26.8`):

| What Reference Docs (`ClickStack`) Show | What Happens on Production LTS (`25.7`–`26.8`) | The Verified Production Fix |
|-----------------------------------------|------------------------------------------------|-----------------------------|
| `SET enable_full_text_index = 1` | **`Code: 115 UNKNOWN_SETTING`** | Use `SET allow_experimental_full_text_index = 1` in `--multiquery` & user profile |
| `TYPE text(tokenizer = 'splitByNonAlpha')` | **`Code: 80 INCORRECT_QUERY`** | Use **`TYPE text(tokenizer = 'split') GRANULARITY 1`** |
| `WHERE hasAllTokens(body, ['connection','failed'])` | **`Code: 46 UNKNOWN_FUNCTION`** | Translate in Go query builder to **`hasToken(lower(body), 'connection') AND hasToken(lower(body), 'failed')`** |

<!-- SPEAKER 1:15 — Every ClickHouse + Grafana engineer in the room will screenshot this slide: Code 115, Code 80, and Code 46 fixes! -->

---

![w:920](../../assets/images/diagrams/clickhouse/full-text-index-and-hybrid-iceberg-engine.svg)

<!-- SPEAKER 0:45 — Left side: TYPE text GRANULARITY 1 skipping 125/128 granules; Right side: Hybrid table engine watermark pruning over Iceberg -->

---

## Proving the Inverted Index Fires (`EXPLAIN indexes = 1`)

When our Grafana Scenes Go backend translates `"connection failed"` into ANDed `hasToken(lower(body), ...)` predicates:

```text
ReadFromMergeTree (default.otel_logs)
Indexes:
  PrimaryKey
    Keys: timestamp
    Parts: 4/12  ·  Granules: 128/940
  Skip
    Name: idx_body_text
    Description: text GRANULARITY 1
    Parts: 1/4   ·  Granules: 3/128   <-- Skipped 97.6% of granules in the hour!
```

And for 90–365+ day lakehouse retention, **Altinity's `Hybrid` Table Engine** pairs hot `ReplicatedMergeTree` with cold **Apache Iceberg (Parquet on S3)** using explicit time-watermark predicates so 15-minute Grafana dashboard queries prune cold Iceberg metadata at plan time!

<!-- SPEAKER 1:00 — Show the exact EXPLAIN indexes = 1 output: 940 -> 128 -> 3 granules read -->

---

## Part 4: Cutting 100 TB/Day Storage from $49.9k/mo to $4.99k/mo (`chinit` + CAS)

To run 100 TB/day (`3.04 PB/month` raw → `6.58 TB/day` at `15.2×` ZSTD) at **$0.0015/GB (7d)** to **$0.0028/GB (33d)**:

1. **Content-Addressed Storage (`CAS`, Altinity Antalya 26.8 LTS):**
   - Replaces `R×` (`10×`) per-replica S3 cold copies (`$49,934/mo`) with **one shared `1×` `XXH3-128` S3 pool (`$4,993/mo`)**
   - Replicas attach cold history in **2.4s** via zero-byte `CA_RELINK_COOKIE` pointers (`0 bytes` downloaded)
2. **100% `*gd` Graviton Spot Readers + `1.8 GB/s` Local NVMe Cache:**
   - Local NVMe instance store is **`13×` faster** than `gp3` EBS (`1.8 GB/s` vs `131–149 MB/s`) at **`$0` extra EBS cost**
   - Lazy `SLRU` byte-range cache only warms the exact column granules Grafana panels or AI agents scan
3. **Bootstrapped Without K8s Overhead via Open-Source `chinit` (`Apache-2.0`):**
   - Embeds `Altinity/clickhouse-operator` (`pkg/chop`, **PR #2160/#2161**) in a single static Go binary on cloud VMs

<!-- SPEAKER 1:10 — Tie the storage layer together: 1x S3 CAS + 1.8 GB/s Spot NVMe readers + chinit -->

---

![w:920](../../assets/images/diagrams/clickhouse/cas-spot-nvme-80tb-20261119.svg)

<!-- SPEAKER 0:45 — 81.86 TB/day Spot chaos test: 334,739,767 exact rows across 6 AWS Spot reclaims, 0 data loss -->

---

## Verified 100 TB/Day & 30.4 TB/Day Soak Economics

Validated across an **81.86 TB/day Spot chaos burst** (`334.7M` rows, `6` Spot reclaims, `0` data loss) and a **12-hour 30.4 TB/day soak** (`5.97 billion` rows, `11.8 TB` raw NDJSON at **$33.90 total run cost = $0.0029/GB**):

| Cost Component (`100 TB/day` = `3.04 PB/mo`) | 7-Day Retention | 33-Day Retention | Architectural Lever |
|----------------------------------------------|-----------------|------------------|---------------------|
| **Writers (`1×` OD `writer-0` + `9×` `*gd` Spot)** | `$2,290 / mo` | `$2,290 / mo` | Local NVMe hot merge path (`$0` hot EBS) |
| **Readers (`6×` `*gd` 100% Spot)** | `$330 / mo` | `$330 / mo` | `1.8 GB/s` local NVMe `cas_cache` |
| **Keepers (`3×` OD) + Metadata EBS** | `$295 / mo` | `$295 / mo` | Small `64–128 GB gp3` catalog disks |
| **Shared `1×` S3 CAS Cold Pool** | `$1,059 / mo` | `$4,993 / mo` | S3 Standard (avoids 30d IA early-delete fee!) |
| **S3 API PUTs + NLB + DynamoDB** | `$730 / mo` | `$730 / mo` | `~1 GiB` wide parts + free S3 Gateway Endpoint |
| **Total All-In Cluster Cost** | **$4,704 / mo** | **$8,638 / mo** | **$0.0015/GB (7d)** · **$0.0028/GB (33d)** |

<!-- SPEAKER 1:00 — Hold for screenshot: full bottom-up economics of 100 TB/day observability -->

---

## Five Takeaways for Your Observability Platform

1. **Design for dual consumers (Grafana Scenes + MCP Agents)** — never put `session_id` in Prometheus labels, and stamp 32-char OTel `trace_id` on every log line
2. **Use `TYPE text(tokenizer = 'split') GRANULARITY 1`** + ANDed `hasToken(lower(body), ...)` predicates for sub-second free-text log search on ClickHouse LTS (and verify with `EXPLAIN indexes = 1`)
3. **Buffer high-volume OTel ingest through `S3Queue`** + local NVMe wide-part compaction (`~1 GiB`) to eliminate S3 PUT storms
4. **Replace `R×` per-replica S3 copies with `1×` Content-Addressed S3 (`CAS`)** and 100% Spot NVMe readers (`1.8 GB/s`) to hit **$0.0015–$0.0028/GB**
5. **Boot and self-heal VM fleets with `chinit` (`github.com/stackgenhq/chinit`)** — or run the 3-node ClickHouse + Keeper + OTel Collector stack locally in 60s via `docker compose up -d`

<!-- SPEAKER 0:55 — 5 concrete takeaways spanning OTel, Grafana Scenes, ClickHouse TYPE text, and CAS + chinit -->

---

<!-- _class: title-slide -->

# Thank You & Open-Source Links

**Open-Source ClickHouse + OTel Bootstrapper (Apache-2.0):** [github.com/stackgenhq/chinit](https://github.com/stackgenhq/chinit)  
**Official CNCF Blog Feature:** [cncf.io/blog — You Can't Debug What You Can't See: Observability for AI Agents](https://www.cncf.io/blog/2026/08/04/you-cant-debug-what-you-cant-see-observability-for-ai-agents/)  
**Engineering Series (158 Monographs):** [productionnotes.dev](https://productionnotes.dev/)  
**Upstream ClickHouse & Altinity PRs:** `ClickHouse/ClickHouse#131832–131835` · `Altinity/ClickHouse#2916–2920` · `Altinity/clickhouse-operator#2160–2161`

Sabith K Soopy · [@sks](https://github.com/sks) · Founding Principal Engineer, StackGen

<!-- SPEAKER 0:30 — Thank audience and open floor for questions -->
