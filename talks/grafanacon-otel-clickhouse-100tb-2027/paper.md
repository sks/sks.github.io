# 100 TB/Day Observability for Humans and AI Agents: Grafana Scenes, OpenTelemetry Span Logs, `TYPE text` Skipping Indexes, and ClickHouse Content-Addressed S3 at $0.0015/GB

**Author:** Sabith K Soopy (Founding Principal Engineer, StackGen; `@sks`)  
**Target Venues:** GrafanaCON 2027 (New York, NY) · KCD Texas 2027 (Austin, TX) · DevOpsDays 2027 · Percona Live Bay Area 2027  
**Open-Source & Foundation Artifacts:**
- **Official CNCF Blog Publication (Aug 4, 2026):** [*"You Can't Debug What You Can't See — Observability for AI Agents"*](https://www.cncf.io/blog/2026/08/04/you-cant-debug-what-you-cant-see-observability-for-ai-agents/)
- **Open-Source ClickHouse + OTel Bootstrapper (Apache-2.0):** [`github.com/stackgenhq/chinit`](https://github.com/stackgenhq/chinit) · [`stackgenhq.github.io/chinit`](https://stackgenhq.github.io/chinit/)
- **Upstream ClickHouse & Altinity Contributions:** [`ClickHouse/ClickHouse#131832–#131835`](https://github.com/ClickHouse/ClickHouse/pulls) (`S3Queue` scheduler pool & idle unregister), [`Altinity/ClickHouse#2916–#2920`](https://github.com/Altinity/ClickHouse/pulls) (Content-Addressed Storage C++ engine), [`Altinity/clickhouse-operator#2160–#2161`](https://github.com/Altinity/clickhouse-operator/pull/2160)
- **Engineering Monographs:** [`productionnotes.dev/blog/clickhouse-full-text-index-hybrid-tables-iceberg/`](https://productionnotes.dev/blog/clickhouse-full-text-index-hybrid-tables-iceberg/) · [`productionnotes.dev/blog/clickhouse-100tb-day-cas-nvme-spot-data-flow/`](https://productionnotes.dev/blog/clickhouse-100tb-day-cas-nvme-spot-data-flow/) · [`productionnotes.dev/blog/observability-tools-agents-actually-call/`](https://productionnotes.dev/blog/observability-tools-agents-actually-call/)

---

## Abstract

Cloud-native observability platforms in 2027 must simultaneously serve two workloads with orthogonal query access patterns: (1) **human on-call engineers** driving interactive **Grafana Scenes** log, metric, and trace explorers requiring sub-second free-text filtering, facet histograms, and 1-click trace-to-log correlation; and (2) **autonomous Site Reliability Engineering (`SRE`) AI agents** executing multi-step diagnostic workflows over the Model Context Protocol (`MCP`) while emitting high-cardinality procedure spans (`plan → gather → present`), per-tool token/cost attribution, and evidence receipts. Operating a unified telemetry backend for both consumers at $30\text{--}100\text{ TB/day}$ ($0.9\text{--}3.04\text{ PB/month}$) exposes four systemic bottlenecks: Prometheus label-cardinality explosions on agent session identifiers, multi-million-request object-storage `PUT`/`LIST` storms during `S3Queue` ingestion, undocumented DDL and query-planner incompatibilities (`Code: 344`, `Code: 80`, `Code: 46`) when deploying ClickHouse's experimental inverted full-text index (`INDEX ... TYPE text`) on production LTS builds, and the $R\times$ cold-storage replication multiplier of standard object-tiered `ReplicatedMergeTree` tables.

This paper presents the end-to-end architecture and empirical validation of our petabyte-scale open-source observability stack combining **OpenTelemetry**, **Grafana Scenes**, **ClickHouse `S3Queue`**, **Altinity Antalya Content-Addressed Storage (`CAS`)**, **Apache Iceberg (`Hybrid` Table Engine)**, and our Apache-2.0 VM bootstrapper **`chinit`**. We detail: (1) a dual-sink telemetry contract that keeps Prometheus cardinality bounded while correlating W3C `traceparent` spans across microservices and AI agent loops; (2) the Go query-translator contract enabling `TYPE text(tokenizer = 'split') GRANULARITY 1` skipping indexes to prune $97.6\%$ of granules ($125/128$) on production ClickHouse `25.7–26.8` LTS builds alongside watermark-pruned `Hybrid` Iceberg tables; (3) five `S3Queue` and hot-NVMe compaction optimizations (including upstream C++ patches `ClickHouse/ClickHouse#131832–#131835`) that eliminated a $16.8\text{M}$-request S3 API storm; and (4) live chaos and day-scale soak benchmarks ($81.86\text{ TB/day}$ Spot chaos burst and $12\text{-hour}$ $30.4\text{ TB/day}$ soak across $5.97\times 10^9$ rows) demonstrating zero data loss at a verified bottom-up unit cost of **$0.0015\text{--}0.0029\text{ USD/GB}$**.

---

## 1. Dual-Consumer Observability Architecture: Grafana Scenes Humans & MCP AI Agents

### 1.1 The Dual-Sink Telemetry & Cardinality Contract

As established in our August 2026 CNCF Blog specification (*"You Can't Debug What You Can't See — Observability for AI Agents"*), traditional application performance monitoring (`APM`) captures request latency and HTTP status codes but cannot detect an autonomous agent burning $40,000$ tokens in a retry loop or synthesizing an ungrounded root-cause narrative. However, naively emitting agent session telemetry into a microservice metrics backend destroys time-series index performance.

We enforce a strict separation of duties across two telemetry sinks:
1. **Low-Cardinality Metrics Sink (Prometheus / Grafana Mimir):** Records golden counters, token burn rates, per-tool latency histograms, loop-detection circuit breakers, and `PrefixDivergenceTotal` cache-bust counters. Labels are strictly bounded to `{agent_name, archetype, tool_name, stage, status}` ($\le 10^4$ active series). High-cardinality identifiers (`session_id`, `turn_id`, `trace_id`, `user_id`) are **forbidden** in metric labels.
2. **High-Cardinality Span & Log Sink (OpenTelemetry `OTLP` $\rightarrow$ ClickHouse `otel_logs` & `opentelemetry_span_log`):** Every agent session emits a root procedure trace decomposed into **`plan → gather → present`** stage spans, propagating W3C `traceparent` headers across all outbound MCP tool invocations and subagent delegations. Application and agent logs record the exact 32-character lowercase hexadecimal OpenTelemetry `trace_id` (rather than isolated HTTP router request IDs), enabling zero-join-mismatch `Trace → Logs` drill-down in Grafana Scenes.

### 1.2 Designing MCP Observability Tools Agents Actually Use Well

Empirical analysis of production agent investigations revealed that exposing raw human-oriented log queries to an LLM degrades root-cause accuracy. Our MCP observability server shapes telemetry responses around three invariants:
- **Golden-Signal First Summary:** Before returning raw log lines, tool responses emit a structured header summarizing error-rate delta, latency quantiles ($p_{50}, p_{95}, p_{99}$), and top-5 anomalous attribute values (`service_name`, `k8s.pod.name`, `error.type`).
- **Window-Adaptive Rollup Grain:** Query builders automatically select aggregation intervals proportional to lookback window $\Delta t$ ($10\text{s}\text{--}1\text{m}$ step for $\Delta t \le 30\text{m}$; $1\text{h}$ step for $7\text{-day}$ seasonal comparisons), preventing single queries from returning $>10^5$ data points.
- **Opaque Cursor Spill Paging & `⟦ccr:sha256⟧` Handles:** Oversized multi-query responses ($>8\text{ KB}$) are never destructively truncated; they return an explicit `inventory.result_names[]` manifest, an opaque continuation `next_cursor`, and a content-addressed `⟦ccr:sha256⟧` handle inspectable via zero-LLM `tidwall/gjson` and BM25 queries.

---

## 2. Sub-Second Grafana Scenes Log Search: ClickHouse `TYPE text` Indexes & `Hybrid` Iceberg Tables

In building our **Grafana Scenes LogExplorer** application (`124` PRs in `grafana-logexplorer-app`), our primary query-performance objective was delivering sub-second free-text search over billions of `otel_logs` rows without operating a separate Elasticsearch cluster.

### 2.1 Resolving Three Undocumented `TYPE text` Index Traps on ClickHouse LTS Builds

ClickHouse's [`ClickStack`](https://github.com/ClickHouse/ClickStack) reference architecture showcases an inverted full-text data-skipping index (`INDEX ... TYPE text`). However, ClickStack's reference DDL targets bleeding-edge ClickHouse `26.10+` syntax. Deploying that DDL onto production container and cluster LTS builds (`25.7.5.34` through `26.8`) triggers three immediate runtime exceptions:

| Reference `ClickStack` Syntax (`26.10+`) | Exception on Production LTS (`25.7–26.8`) | Root Cause & Verified Production Equivalent |
|---|---|---|
| `ADD INDEX ... TYPE text(...)` without session setting | **`Code: 344 SUPPORT_IS_DISABLED`** | Requires `SET allow_experimental_full_text_index = 1;` in the **same** `--multiquery` migration session and persisted in the Grafana query user's `SETTINGS PROFILE`. |
| `SET enable_full_text_index = 1;` | **`Code: 115 UNKNOWN_SETTING`** | Renamed in `26.10+`; on `25.7–26.8`, only `allow_experimental_full_text_index = 1` exists. |
| `TYPE text(tokenizer = 'splitByNonAlpha')` | **`Code: 80 INCORRECT_QUERY`** | `splitByNonAlpha` is rejected by the LTS parser. Accepted values are `'default'`, `'ngram'`, `'split'`, and `'no_op'`. Use **`TYPE text(tokenizer = 'split') GRANULARITY 1`**. |
| `WHERE hasAllTokens(lower(body), ['connection','failed'])` | **`Code: 46 UNKNOWN_FUNCTION`** | `hasAllTokens()` and `hasTokens()` do not exist on `25.7–26.8`. Translate multi-word search queries in Go into conjunctions: **`hasToken(lower(body), 'connection') AND hasToken(lower(body), 'failed')`**. |

### 2.2 Zero-Downtime Backfill and Granule-Skip Proof (`EXPLAIN indexes = 1`)

To add inverted text indexing onto an existing multi-terabyte `otel_logs` table storing attributes in `attributes_json Map(String, String)`, we execute a three-step online migration:

```sql
SET allow_experimental_full_text_index = 1;

ALTER TABLE default.otel_logs
  ADD COLUMN IF NOT EXISTS body String MATERIALIZED attributes_json['message'];

ALTER TABLE default.otel_logs
  ADD INDEX IF NOT EXISTS idx_body_text lower(body)
  TYPE text(tokenizer = 'split') GRANULARITY 1;

ALTER TABLE default.otel_logs
  MATERIALIZE INDEX idx_body_text;
```

Inspecting the execution plan via `EXPLAIN indexes = 1` for a 1-hour search query (`hasToken(lower(body), 'connection') AND hasToken(lower(body), 'failed')`) confirms two-stage pruning:
1. **`PrimaryKey` (`timestamp`):** Prunes `940` total table granules down to `128` granules in the target hour ($4/12$ parts).
2. **`Skip` (`idx_body_text`, `text GRANULARITY 1`):** Prunes `125` of the `128` surviving granules—reading only **$3$ granules ($2.34\%$)** from disk. For exact quoted phrase searches (`"connection failed"`), the Go query builder appends `AND body ILIKE '%connection failed%'` *after* the `hasToken()` conjunctions so `ILIKE` inspects only the 3 surviving granules.

### 2.3 Bridging Hot `ReplicatedMergeTree` and Cold Apache Iceberg via Altinity's `Hybrid` Engine

When compliance or seasonal trend analysis requires retaining logs for $90\text{--}365+\text{ days}$ in open lakehouse formats (`Parquet` on S3 via **Apache Iceberg**), standard ClickHouse `VIEW ... UNION ALL` or `Merge` tables probe cold Iceberg S3 metadata even when a Grafana dashboard requests only the last 15 minutes.

Altinity Antalya's **`Hybrid` Table Engine** associates each physical table segment with an explicit boolean watermark predicate (e.g., `timestamp >= now() - INTERVAL 33 DAY` for hot/CAS `ReplicatedMergeTree`, and `timestamp < now() - INTERVAL 33 DAY` for `IcebergS3`). At query-planning time, `Hybrid` prunes non-overlapping cold Iceberg segments completely for operational dashboard queries while supporting transparent cross-tier SQL queries over the full 365-day horizon.

---

## 3. Stopping the 16.8M-Request `S3Queue` Ingest Storm & Upstream C++ Patches

To decouple bursty OpenTelemetry Collector traffic from ClickHouse writer locks at $30\text{--}100\text{ TB/day}$, collectors write compressed NDJSON/OTLP batches into an S3 staging bucket consumed by ClickHouse `ENGINE = S3Queue` tables in `Ordered` mode.

During high-throughput stress testing, naive `S3Queue` configurations generated an annualized pace of $16.8\text{ million}$ S3 `PUT`/`LIST`/`GET` requests per day. We eliminated this storm through five coordinated fixes:
1. **Collector Batch Sizing & Free VPC S3 Gateway Endpoint:** Configured collectors to flush $10\text{--}50\text{ MB}$ compressed batches over the regional AWS VPC S3 Gateway Endpoint ($\$0.00/\text{GB}$ data-processing fee, saving $\$18,000+/\text{month}$ vs. NAT Gateways).
2. **Local NVMe Hot Compaction (`perform_ttl_move_on_insert = false`):** Forced inserts to land on the writer's bundled `*gd` local NVMe SSD ($\sim 950\text{ GB}$, $2\text{--}4\times$ `gp3` throughput) where background `MergeTree` threads compact hundreds of small inserts into $\sim 1\text{ GiB}$ wide ZSTD parts ($\gamma = 15.2\times$) before aging them once to cold S3.
3. **Dedicated Message-Broker Schedule Pool ([`ClickHouse/ClickHouse#131832`](https://github.com/ClickHouse/ClickHouse/pull/131832)):** Moved `ObjectStorageQueue` (`S3Queue`/`AzureQueue`) streaming tasks off the general background schedule pool onto a dedicated `MessageBrokerSchedulePool` to prevent merge starvation.
4. **Idle Queue Unregistration ([`ClickHouse/ClickHouse#131834`](https://github.com/ClickHouse/ClickHouse/pull/131834)) & Legacy Setting Compatibility ([`#131835`](https://github.com/ClickHouse/ClickHouse/pull/131835)):** Added `idle_unregister_threshold_ms` so drained ephemeral replicas cleanly unregister from Keeper without continuous polling.

---

## 4. $100\text{ TB/Day}$ Economics with `chinit` and Content-Addressed S3 ($0.0015\text{--}0.0028/\text{GB}$)

Combining **`stackgenhq/chinit`** (`v0.2.18`, Apache-2.0, embedding `Altinity/clickhouse-operator` `pkg/chop` via [`PR #2160`](https://github.com/Altinity/clickhouse-operator/pull/2160) & [`#2161`](https://github.com/Altinity/clickhouse-operator/pull/2161)) with **Altinity Antalya Content-Addressed Storage (`CAS`)** (`1\times` shared `XXH3-128` cold S3 pool + zero-byte `CA_RELINK_COOKIE` replica relinking + upstream C++ GC optimizations [`Altinity/ClickHouse#2916–#2920`](https://github.com/Altinity/ClickHouse/pulls)) and **100% `*gd` Spot NVMe readers** ($1.8\text{ GB/s}$ sequential read, $13\times$ faster than `gp3` EBS at $\$0$ EBS cost) yields the following verified economics:

| Benchmark / Cluster Configuration | Raw Volume & Row Count | Verified Outcome & Unit Cost |
|---|---|---|
| **Live $81.86\text{ TB/Day}$ Spot Chaos Test** | $466,820\text{ rec/s}$ · $334,739,767\text{ rows}$ ($15.57\times$ ZSTD) | Survived $6$ live AWS Spot reclaims across $100\%$ Spot writers/readers with **$0$ data loss** and $49\text{s}$ staging drain ($\$0.0662$ S3 API cost). |
| **12-Hour $30.4\text{ TB/Day}$ Continuous Soak** | $11.8\text{ TB}$ raw NDJSON · $5.97\times 10^9\text{ rows}$ ($175,770\text{ rec/s}$) | **$0$ lost/duplicate rows**; total bottom-up AWS cluster cost **$\$33.90$ Spot-blended = $\$0.0029/\text{GB}$** ($\$2.90/\text{TB}$). |
| **Full $100\text{ TB/Day}$ Cluster ($3.04\text{ PB/mo}$)** | $6.58\text{ TB/day}$ net compressed ($15.2\times$ ZSTD) | **$\$4,704/\text{mo}$ ($\$0.0015/\text{GB}$) at $7\text{d}$** · **$\$8,638/\text{mo}$ ($\$0.0028/\text{GB}$) at $33\text{d}$** (saving $\$44,941/\text{mo}$ vs. $10\times$ non-CAS S3). |

---

## References

1. Sabith K Soopy, *"You can't debug what you can't see — Observability for AI Agents,"* Official Cloud Native Computing Foundation (CNCF) Blog, August 4, 2026. [https://www.cncf.io/blog/2026/08/04/you-cant-debug-what-you-cant-see-observability-for-ai-agents/](https://www.cncf.io/blog/2026/08/04/you-cant-debug-what-you-cant-see-observability-for-ai-agents/)
2. Sabith K Soopy, *"ClickHouse Full-Text Skipping Indexes (`TYPE text`) and Altinity Hybrid Tables (`MergeTree` + `Iceberg`): What Works in Production vs. the Docs,"* Production Notes (`productionnotes.dev`), November 2026. [https://productionnotes.dev/blog/clickhouse-full-text-index-hybrid-tables-iceberg/](https://productionnotes.dev/blog/clickhouse-full-text-index-hybrid-tables-iceberg/)
3. Sabith K Soopy, *"100 TB/Day ClickHouse on AWS: Continuous Spot Data Flows, NVMe Cache, and CAS Cold-Tier Cost,"* and *"What a 12-Hour 30 TB/Day Soak ($0.0029/GB) Taught Us About ClickHouse CAS C++ Internals,"* Production Notes, November 2026. [https://productionnotes.dev/blog/clickhouse-100tb-day-cas-nvme-spot-data-flow/](https://productionnotes.dev/blog/clickhouse-100tb-day-cas-nvme-spot-data-flow/)
4. StackGen Open Source, *"`chinit`: Declarative Single-Binary ClickHouse + OpenTelemetry Node Bootstrapper (`deploy/compose/compose.yaml`),"* Apache-2.0 Repository. [https://github.com/stackgenhq/chinit](https://github.com/stackgenhq/chinit)
