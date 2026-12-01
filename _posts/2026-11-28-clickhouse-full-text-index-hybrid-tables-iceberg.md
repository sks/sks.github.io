---
layout: post
title: "ClickHouse Full-Text Skipping Indexes (TYPE text) and Altinity Hybrid Tables (MergeTree + Iceberg): What Works in Production vs. the Docs"
date: 2026-11-28 09:00:00 -0800
series: "ClickHouse on AWS: Self-Managed from First Principles"
series_order: 48
mermaid: true
description: "What happened when we adopted ClickStack's inverted full-text index (INDEX ... TYPE text) on self-managed ClickHouse LTS builds (why splitByNonAlpha and hasAllTokens fail with Code 80 and Code 46, and how tokenizer='split' + ANDed hasToken() skips granules), plus how Altinity Antalya's Hybrid Table Engine bridges hot ReplicatedMergeTree and cold Apache Iceberg with watermark pruning."
image: /assets/images/diagrams/clickhouse/full-text-index-and-hybrid-iceberg-engine.svg
tags: [clickhouse, iceberg, s3, search, observability, architecture, altinity, sql]
permalink: /blog/clickhouse-full-text-index-hybrid-tables-iceberg/
faqs:
  - question: "Why does ClickStack's TYPE text(tokenizer = 'splitByNonAlpha') fail with Code 80 INCORRECT_QUERY on ClickHouse LTS?"
    answer: "ClickStack's reference schemas target bleeding-edge ClickHouse 26.10+, which renamed and expanded the experimental full-text index tokenizers. On production LTS and stable builds (such as 25.7 through 26.8), the accepted tokenizer values are 'default', 'ngram', 'split', and 'no_op'. Using tokenizer = 'split' provides the exact same non-alphanumeric boundary splitting without throwing Code 80."
  - question: "Why does hasAllTokens() throw Code 46 UNKNOWN_FUNCTION when querying a ClickHouse TYPE text index?"
    answer: "hasAllTokens() and hasTokens() were introduced alongside enable_full_text_index in newer upstream releases. On 25.7–26.8 builds, you enable the index with SET allow_experimental_full_text_index = 1 and rewrite multi-word searches into conjunctions of hasToken(lower(body), 'token1') AND hasToken(lower(body), 'token2'). EXPLAIN indexes = 1 confirms that ClickHouse uses the TYPE text index (GRANULARITY 1) to skip non-matching granules for every ANDed hasToken() predicate."
  - question: "How do you backfill a ClickHouse TYPE text skipping index onto an existing table without dropping data?"
    answer: "Run three statements in a single --multiquery session (with SET allow_experimental_full_text_index = 1 at the top): (1) ALTER TABLE ... ADD COLUMN IF NOT EXISTS body String MATERIALIZED attributes_json['message'], (2) ALTER TABLE ... ADD INDEX IF NOT EXISTS idx_body_text lower(body) TYPE text(tokenizer = 'split') GRANULARITY 1, and (3) ALTER TABLE ... MATERIALIZE INDEX idx_body_text."
  - question: "How does Altinity's Hybrid Table Engine differ from a ClickHouse VIEW with UNION ALL or the Merge engine?"
    answer: "A VIEW ... UNION ALL or Merge engine table has no explicit segment watermark metadata, so queries often open and probe cold S3/Iceberg metadata even when the user's WHERE clause only asks for the last 15 minutes. Altinity Antalya's Hybrid table engine pairs each physical table segment (for example, hot ReplicatedMergeTree and cold IcebergS3) with an explicit boolean watermark predicate (such as timestamp >= now() - INTERVAL 7 DAY). Like Distributed, Hybrid prunes non-overlapping segments at query planning time and pushes down WHERE filters, LIMITs, and partial aggregations."
  - question: "When should I use S3-tiered ReplicatedMergeTree with CAS versus Hybrid tables with Apache Iceberg?"
    answer: "Use S3-tiered ReplicatedMergeTree (with or without CAS) for your active operational window (7 to 33 days) where sub-second sparse-index + TYPE text needle-in-a-haystack queries dominate and all readers are ClickHouse nodes. Add a Hybrid table over Apache Iceberg (Parquet on S3) for long-horizon retention (90 to 365+ days) when you want open-format lakehouse interoperability with Spark, Trino, Athena, or DuckDB without changing your application's SQL table name."
---

Every engineer running a self-managed ClickHouse log platform eventually asks two questions:

1. **"Can we get fast inverted full-text search on log bodies (`INDEX ... TYPE text`) like ClickHouse's official ClickStack reference architecture without maintaining a separate Elasticsearch cluster?"**
2. **"Can we query hot `ReplicatedMergeTree` data and cold Apache Iceberg (`Parquet` on S3) data through one logical table without paying an S3 metadata tax on every 15-minute dashboard query?"**

While evolving the log analytics backend paired with our [self-managed ClickHouse cluster on AWS](/series/clickhouse-on-aws/), we tested both capabilities hands-on: first running a verification spike on ClickHouse's experimental `TYPE text` skipping index across container and cluster builds (`25.7` through `26.8`), and then evaluating Altinity Antalya's **[Hybrid Table Engine](https://altinity.com/blog/introducing-hybrid-tables-transparent-query-on-clickhouse-mergetree-and-iceberg-data)** for transparent hot-MergeTree-to-cold-Iceberg routing.

What we found is a classic production lesson: **copy-pasting DDL from bleeding-edge reference repositories fails immediately on production builds with three distinct error codes (`Code: 344`, `Code: 80`, `Code: 46`)—but with two small query-translator adaptations, the underlying inverted index works and skips granules cleanly.**

Here are the exact failures, the verified DDL and Go query-router contract, and how Hybrid Tables fit into our [tiered S3 and CAS storage architecture](/blog/clickhouse-fleet-evolution-non-cas-to-cas-blueprint/).

{% include chinit-callout.html %}

**Key takeaways**

- **ClickStack's `TYPE text` DDL targets `26.10+`; LTS/stable builds need two syntax changes.** Replace `tokenizer = 'splitByNonAlpha'` (fails with `Code: 80 INCORRECT_QUERY`) with `tokenizer = 'split'`, and replace `hasAllTokens(body, [...])` (fails with `Code: 46 UNKNOWN_FUNCTION`) with ANDed `hasToken(lower(body), 'tok')` predicates.
- **Put `SET allow_experimental_full_text_index = 1` in the same `--multiquery` session and user profile.** Without it, `CREATE` and `ALTER ... ADD INDEX` fail with `Code: 344 SUPPORT_IS_DISABLED` (while `enable_full_text_index` throws `Code: 115 UNKNOWN_SETTING` on `25.7`).
- **Verify granule skipping with `EXPLAIN indexes = 1`, not vibes.** Confirm `Skip / Name: idx_body_text / Description: text GRANULARITY 1` appears in the query plan both for newly created tables and for existing tables backfilled with `MATERIALIZE INDEX`.
- **Use Altinity's `Hybrid` engine when retention outgrows ClickHouse-only storage.** Unlike `VIEW ... UNION ALL`, `ENGINE = Hybrid(...)` pairs each physical table segment with a time-watermark predicate so 24-hour dashboard queries prune cold Apache Iceberg segments at plan time.
{: .key-takeaways}

---

![ClickHouse TYPE text Full-Text Skipping Index Contract and Altinity Hybrid Table Engine Architecture](/assets/images/diagrams/clickhouse/full-text-index-and-hybrid-iceberg-engine.svg)

---

## Part 1: What Actually Happens When You Copy ClickStack's `TYPE text` Index onto Production Builds

ClickHouse's [`ClickStack`](https://github.com/ClickHouse/ClickStack) repository showcases an inverted full-text data-skipping index (`INDEX ... TYPE text(...)`) designed to accelerate free-text log searches (`"connection failed"`, `"timeout exceeded"`) over JSON and string columns without falling back to full-column `ILIKE '%...%'` scans.

When we took the reference DDL and query patterns from ClickStack (written against bleeding-edge `26.10`) and ran them against our container pin (`clickhouse/clickhouse-server:25.7.5.34`) and `26.x` LTS cluster definitions, we hit **three immediate errors**:

| What the Reference Docs / ClickStack Use | What Happened on `25.7.5.34` | Why It Failed & the Working Equivalent |
|---|---|---|
| `ADD INDEX idx lower(body) TYPE text(...)` without session setting | **`Code: 344 SUPPORT_IS_DISABLED`** | Requires `SET allow_experimental_full_text_index = 1;` in the **same** `--multiquery` migration script (and on the query user's `SETTINGS PROFILE`). |
| `SET enable_full_text_index = 1;` | **`Code: 115 UNKNOWN_SETTING`** | The setting was renamed in `26.10+`. On `25.7`–`26.8`, only `allow_experimental_full_text_index = 1` exists and is sufficient. |
| `TYPE text(tokenizer = 'splitByNonAlpha')` | **`Code: 80 INCORRECT_QUERY`** | `splitByNonAlpha` is rejected. Accepted tokenizers are **`'default'`, `'ngram'`, `'split'`, and `'no_op'`**. `'split'` splits on non-alphanumeric boundaries identically. |
| `WHERE hasAllTokens(lower(body), ['connection', 'failed'])` | **`Code: 46 UNKNOWN_FUNCTION`** | Neither `hasAllTokens()` nor `hasTokens()` exists on `25.7`. Rewrite into **`hasToken(lower(body), 'connection') AND hasToken(lower(body), 'failed')`**. |

### The Verified Zero-Downtime Migration Contract

Our log tables store structured attributes in a `Map(String, String)` column (`attributes_json`). To add full-text indexing onto an existing table without dropping or recreating data, we verified the complete `ALTER` + `MATERIALIZE` path:

```sql
-- Must run in the same --multiquery session (and be persisted in the query user's profile)
SET allow_experimental_full_text_index = 1;

-- 1. Extract the hot search target into a MATERIALIZED column
ALTER TABLE default.otel_logs
  ADD COLUMN IF NOT EXISTS body String MATERIALIZED attributes_json['message'];

-- 2. Add the inverted text skipping index at GRANULARITY 1
ALTER TABLE default.otel_logs
  ADD INDEX IF NOT EXISTS idx_body_text lower(body)
  TYPE text(tokenizer = 'split') GRANULARITY 1;

-- 3. Backfill the index across existing MergeTree parts asynchronously
ALTER TABLE default.otel_logs
  MATERIALIZE INDEX idx_body_text;
```

### Proving the Index Fires with `EXPLAIN indexes = 1`

Never ship a ClickHouse skipping index without checking `EXPLAIN indexes = 1`. In ClickHouse, an index whose expression doesn't match the `WHERE` predicate's exact AST (for example, indexing `lower(body)` but querying `hasToken(body, 'Error')` without `lower()`) silently compiles and scans 100% of the granules.

When our Go query builder translates a multi-word full-text search (`"connection failed"`) into:

```sql
EXPLAIN indexes = 1
SELECT timestamp, service_name, body
FROM default.otel_logs
WHERE timestamp >= now() - INTERVAL 1 HOUR
  AND hasToken(lower(body), 'connection')
  AND hasToken(lower(body), 'failed')
ORDER BY timestamp DESC
LIMIT 100;
```

ClickHouse returns the exact granule-skip proof we want:

```text
Expression ((Project names + Projection))
  Limit (preliminary LIMIT)
    Sorting (Sorting for ORDER BY)
      Expression (Before ORDER BY)
        ReadFromMergeTree (default.otel_logs)
        Indexes:
          PrimaryKey
            Keys: timestamp
            Condition: (timestamp in [1795993200, +Inf))
            Parts: 4/12
            Granules: 128/940
          Skip
            Name: idx_body_text
            Description: text GRANULARITY 1
            Parts: 1/4
            Granules: 3/128
```

Look at those last four lines: the primary key narrowed 940 granules down to 128 in the last hour, and `idx_body_text` (`TYPE text GRANULARITY 1`) skipped 125 of those 128 granules—reading only the **3 granules** containing both `'connection'` and `'failed'`. (For exact multi-word quoted phrase searches where token order matters, the query builder still appends `AND body ILIKE '%connection failed%'` *after* the `hasToken()` conjunctions so the inverted index prunes the granules first and `ILIKE` only inspects the 3 surviving blocks.)

---

## Part 2: Bridging Hot `ReplicatedMergeTree` and Cold Apache Iceberg with Altinity's `Hybrid` Table Engine

In [Post 8 of this series](/blog/clickhouse-whats-next-cas-iceberg/), we noted that open table formats like **Apache Iceberg** (`Parquet` files + metadata manifests in S3) are great for 1-year compliance archives and terrible for sub-second live log ingestion. Conversely, `ReplicatedMergeTree` (even backed by our `1×` S3 CAS pool) keeps metadata in ClickHouse's native part format, which external engines like Apache Spark, Trino, AWS Athena, or DuckDB cannot read directly.

What if you want **both** behind a single SQL table name (`default.otel_logs_all`) so your Grafana dashboards and AI SRE agents don't have to know which storage engine holds last Tuesday versus last August?

### Why `VIEW ... UNION ALL` and `ENGINE = Merge` Disappoint on S3 Lakehouses

If you stitch a hot `ReplicatedMergeTree` table (`0–7 days`) and a cold `IcebergS3` table (`7–365 days`) together with a standard SQL view:

```sql
CREATE VIEW default.otel_logs_union AS
SELECT * FROM default.otel_logs_hot
UNION ALL
SELECT * FROM default.otel_logs_iceberg_cold;
```

every query against `otel_logs_union`—even one with `WHERE timestamp >= now() - INTERVAL 15 MINUTE`—must plan and initialize **both** branches of the `UNION ALL`. While `otel_logs_hot` uses its sparse primary key in microseconds, the `otel_logs_iceberg_cold` branch still has to resolve the Iceberg table's current metadata pointer and manifest list in S3 just to discover that zero Parquet files match the 15-minute window. On a dashboard firing 20 panels every 30 seconds, those cold Iceberg metadata `GET`s add up to both latency and S3 API cost.

### How Altinity Antalya's `Hybrid` Engine Prunes Segments by Watermark

Altinity's **Project Antalya** build introduces the **`Hybrid` Table Engine**, which acts like a `Distributed` table over heterogeneous local or remote table segments, with one critical addition: **every segment is registered with an explicit boolean watermark predicate**.

```mermaid
flowchart LR
    Q["SELECT count() FROM otel_logs_hybrid<br/>WHERE timestamp >= now() - INTERVAL 1 HOUR"] --> H["Hybrid Engine Planner<br/>Evaluates segment watermark predicates"]
    H -- "Overlaps: ts >= toDate(now() - 7d)" --> S1["Segment 1: otel_logs_hot<br/>(ReplicatedMergeTree + NVMe + CAS)"]
    H -. "PRUNED AT PLAN TIME!<br/>(ts < toDate(now() - 7d) is FALSE)" .-> S2["Segment 2: otel_logs_iceberg<br/>(IcebergS3 Parquet Lakehouse)<br/>0 S3 metadata GETs issued!"]
    S1 --> R["Sub-second response<br/>(Filter, LIMIT & partial agg pushed down)"]
    style S1 fill:#e8f3ee,stroke:#1f6f50,stroke-width:2px
    style S2 fill:#fdf2f2,stroke:#c05c5c,stroke-width:1.5px,stroke-dasharray: 5 4
```

When you define a `Hybrid` table over a 7-day watermark:

1. **Plan-Time Segment Pruning:** When a query arrives with `WHERE timestamp >= now() - INTERVAL 1 HOUR`, the `Hybrid` planner evaluates that filter against each segment's watermark condition. Because `[now() - 1h, now()]` has zero overlap with `timestamp < toStartOfDay(now() - INTERVAL 7 DAY)`, **the cold Iceberg segment is pruned before execution begins**. ClickHouse issues zero S3 requests to the Iceberg catalog or manifest files.
2. **Distributed-Style Pushdown When Segments Do Overlap:** When a forensic query spans 30 days (`WHERE timestamp BETWEEN now() - INTERVAL 30 DAY AND now()`), `Hybrid` queries both segments in parallel and pushes down `WHERE` filters, `LIMIT`s, and partial aggregation states (`count`, `sum`, `uniq`) to each segment rather than pulling raw rows into a coordinator union.
3. **Auto-Cast Schema Evolution Tolerance:** Log schemas drift over a year of retention. `Hybrid` supports automatic column type widening/casting across segments so adding or widening an attribute column in the hot `ReplicatedMergeTree` table doesn't break historical reads across older Iceberg Parquet partitions.

---

## The Decision Matrix: When to Stop at `ReplicatedMergeTree + CAS` vs. Adding `Hybrid + Iceberg`

Because we already run `ReplicatedMergeTree` with a local NVMe cache and a `1×` S3 CAS cold tier ([at `$0.0015–$0.0029/GB`](/blog/clickhouse-cas-cpp-internals-12h-30tb-soak/)), adding an Iceberg tier is an architectural choice, not a prerequisite. Here is the rule we use:

| Criterion | Stay on `ReplicatedMergeTree + 1× S3 CAS` | Add `Hybrid (ReplicatedMergeTree + IcebergS3)` |
|---|---|---|
| **Retention Horizon** | `7` to `33 days` of active operational logs | `90` to `365+ days` of compliance, audit, or security logs |
| **Query Consumers** | 100% ClickHouse (`Grafana Log Explorer`, SRE AI agents) | Multi-engine (`ClickHouse` for live triage + `Spark`/`Trino`/`Athena`/`DuckDB` for offline analytics) |
| **Search Pattern** | High-QPS needle-in-a-haystack (`TYPE text` + sparse index) | Low-QPS historical batch scans over old months + high-QPS hot window |
| **Operational Moving Parts** | Single engine; zero background Parquet compaction jobs | Requires an export/tiering job (`INSERT INTO FUNCTION s3/iceberg` or compaction worker) to roll aged partitions from MergeTree into Iceberg |

If every consumer of your data speaks ClickHouse SQL and your retention is 30 days or less, **`ReplicatedMergeTree + NVMe cache + 1× CAS` + `TYPE text(tokenizer = 'split')`** is simpler and faster. The moment compliance asks for 365-day retention readable by external Parquet tools, **`Hybrid`** lets you attach an Iceberg archive behind the exact same table name without slowing down a single hot query.
