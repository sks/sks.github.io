---
layout: post
title: "Lifecycle of Data in ClickHouse CAS (Part 1): Interactive t=0 → t=9 D3 Primer — From S3Queue NDJSON & Materialized Views to Parts, Multi-Writer/Multi-Reader Relink, and Latency Hits"
date: 2026-12-02 10:00:00 -0800
series: "ClickHouse on AWS: Self-Managed from First Principles"
series_order: 49
mermaid: true
description: "An interactive D3 (t=0 to t=9) primer and byte-level walkthrough of the Lifecycle of Data in Altinity ClickHouse (Antalya CAS): what a Data Part, Granule, and Mark actually mean, where Materialized Views kick in, how different MergeTree engines shape storage, where performance bottlenecks hit, and how multiple writers and readers share 1× S3 via ClickHouse Keeper and zero-byte relink."
image: /assets/images/diagrams/clickhouse/s3queue-ndjson-to-cas-reader-flow.svg
tags: [clickhouse, cas, antalya, s3queue, ndjson, keeper, s3, architecture, replication, d3, mergetree, materialized-views]
permalink: /blog/clickhouse-s3queue-ndjson-to-antalya-cas-deep-dive/
faqs:
  - question: "How does ClickHouse parse an NDJSON file from S3Queue into columnar MergeTree storage?"
    answer: "An S3Queue background worker streams the file via ReadBufferFromS3 (inflating .zst/.gz on the fly) into JSONEachRowRowInputFormat. The parser splits on newlines, matches JSON keys to the table's schema, and appends typed values directly into vectorized in-memory IColumn buffers. Every max_insert_block_size rows (default 1,048,545), it flushes a columnar Chunk into the attached Materialized View, which sorts the rows by ORDER BY, slices them into 8,192-row granules, builds primary.idx and .cmrk2 marks, and compresses each column into ZSTD/LZ4 .bin blocks."
  - question: "Where do all the small MergeTree part files (count.txt, columns.txt, primary.idx) go on a CAS disk?"
    answer: "They never become separate S3 objects. During Phase A of Cas::PartWriteTxn, files up to 1 MiB (within a 16 MiB per-part inline budget) are classified as inline candidates and packed directly into the banner-framed raw payload zone at the end of the part's compressed .zst manifest (cas_part_manifest). Only larger column data files (.bin and large .cmrk2) are uploaded as content-addressed blobs under blobs/<algo>/<hex[0:2]>/<hex>."
  - question: "Why does Cas::PartWriteTxn write precommitAdd (+1 ref-log edge) before uploading or adopting blobs?"
    answer: "To close the writer-versus-GC race. By making the +1 precommit ref edge durable in cas/ns/stream/<life_id>/_log/ before checking HEAD on any blob, any subsequent GC fold is guaranteed to count the new part's dependency on that blob. When the writer then runs HEAD on an existing blob and verifies no deletion intent exists in blob-intents/, it can safely adopt the blob without re-uploading bytes."
  - question: "What role does ClickHouse Keeper play when using S3Queue with Content-Addressed Storage (CAS)?"
    answer: "Keeper stays strictly on the table control plane: (1) locking and marking S3Queue NDJSON files as /processing -> /processed, (2) checking /blocks/<dedup_hash> for idempotent insert deduplication and allocating monotonic block numbers (/block_numbers), (3) registering /replicas/<writer>/parts/<part> and appending GET_PART to /log, and (4) waking Reader replicas to fetch the part. Crucially, unlike legacy S3 Zero-Copy Replication, Keeper stores zero S3 blob paths, zero per-file reference counts, and zero /zero_copy_locks znodes."
  - question: "How does a Reader instance read a newly inserted part from the Writer without copying data bytes?"
    answer: "When the Reader's ReplicatedMergeTreeQueue sees GET_PART in Keeper, it calls the Writer's DataPartsExchange endpoint advertising its cas_pool_uuid and cas_capabilities=relink_confirm. The Writer returns cookie cas_relink=part_manifest_v2 and streams only the few-kilobyte .zst manifest (zero column .bin bytes). The Reader runs a 3-phase handshake (T1 precommit +1 ref -> T2 confirm Writer's S3 mount slot lease -> T3 promote ref), caches the decoded manifest in RAM (which already holds count.txt, columns.txt, and primary.idx inline), and serves SELECT queries via direct ranged GETs at fixed offset 256 against s3://cas-pool/blobs/."
---

When you decouple **Writer replicas** (which drain streaming NDJSON batches from S3 via `S3Queue`) from **Reader replicas** (which serve user `SELECT` queries behind an NLB) on Altinity ClickHouse (**Antalya `metadata_type = cas`**), a single question comes up in almost every architecture review:

> *"Walk me through a single `batch_0042.ndjson.zst` file landing in S3. How does the Writer claim and parse the NDJSON, how does it lay the columnar bytes down in the shared S3 CAS pool so a Reader instance can read them milliseconds later without copying data, and what exact job is ClickHouse Keeper doing in the middle?"*

If your mental model of ClickHouse on S3 comes from stock `DiskObjectStorage` (`metadata_type = plain` or `local`) or legacy `allow_remote_fs_zero_copy_replication`, several pieces of Antalya's **Content-Addressed Storage (`CAS`)** engine will surprise you:

1. **Most of the files in a `MergeTree` part never become S3 objects at all.** Small files (`count.txt`, `columns.txt`, `checksums.txt`, `primary.idx`, and small `.cmrk2` mark files) are **inlined** into a raw payload zone inside the part's `.zst` manifest.
2. **Large column `.bin` files are stored by content hash with a fixed 256-byte header.** Every blob lives at `blobs/<algo>/<hex[0:2]>/<hex>` and starts with a 256-byte ASCII-padded JSON envelope (`blob_header_len = 256`), so a Reader can issue ranged HTTP `GET`s at `256 + mark_offset` without parsing a header first.
3. **ClickHouse Keeper knows nothing about CAS blobs.** Keeper coordinates *which NDJSON file is being ingested* (`/clickhouse/s3queue/...`) and *which logical data parts exist on each replica* (`/clickhouse/tables/...`), while all blob reference counting, mount-slot leases, and garbage collection live natively in S3.

Below is the complete, byte-level walkthrough—with end-to-end architecture diagrams—tracing one NDJSON file from `S3Queue` ingest on `writer-0` to a `SELECT` query on `reader-0`.

{% include chinit-callout.html %}

**Key takeaways**

- **Streaming NDJSON to vectorized granules happens in RAM before CAS sees a byte.** `JSONEachRowRowInputFormat` parses newline-delimited JSON directly into `IColumn` vectors (`1,048,545` rows per block), and the attached Materialized View sorts, slices into `8,192`-row granules, and ZSTD-compresses each column stream.
- **CAS splits every `MergeTree` part into two storage classes.** Files $\le 1\text{ MiB}$ (up to $16\text{ MiB}$ per part) are packed inline inside the `.zst` part manifest (`cas_part_manifest`), eliminating the $15\text{–}50$ tiny-file `PUT` storm per part. Column `.bin` files $> 1\text{ MiB}$ are content-hashed (`cityhash128`, `xxh3-128`, or `sha256`) and written once to `blobs/<algo>/<hex[0:2]>/<hex>`.
- **`PartWriteTxn` enforces a strict 4-step order (`stageManifest → precommitAdd → putBlob → promote`).** Writing the `+1` precommit ref edge *before* `HEAD`/uploading blobs guarantees a concurrent GC fold can never delete a blob the writer just adopted.
- **Keeper is the table control plane, never the blob ledger.** Keeper prevents duplicate NDJSON file ingestion (`S3Queue`), deduplicates inserted blocks (`/blocks`), assigns block numbers (`/block_numbers`), and triggers replication (`/log/GET_PART`)—with **zero** per-blob znodes.
- **Reader replicas adopt parts via a 3-phase zero-byte relink (`CA_RELINK_COOKIE`).** `reader-0` fetches only the manifest bytes from `writer-0`, verifies `writer-0`'s S3 mount slot lease (`T1 → T2 → T3`), serves `primary.idx` and metadata straight from its in-memory `ManifestDecodeCache` (0 S3 requests), and reads only matching column granules from `blobs/` at offset `256 + mark_offset`.
{: .key-takeaways}

---

![End-to-End Architecture: From S3Queue NDJSON to Reader SELECT on Altinity ClickHouse CAS](/assets/images/diagrams/clickhouse/s3queue-ndjson-to-cas-reader-flow.svg)

---

## The "Lifecycle of Data in ClickHouse CAS" 4-Part Arc

This post kicks off a 4-part source-code-grounded mini-series inside [ClickHouse on AWS: Self-Managed from First Principles](/series/clickhouse-on-aws/) that serves both as a **ClickHouse primer from scratch** and a **C++ internals guide to Altinity Antalya's Content-Addressed Storage (`CAS`)**:

1. **Part 1 (This Post) — Interactive `t=0 → t=9` D3 Primer: From `S3Queue` NDJSON & Materialized Views to Data Parts, Engine Types, Multi-Writer/Multi-Reader Relink, and Latency Bottlenecks**
2. **[Part 2 — Inside `Cas::PartWriteTxn`, `PayloadHybrid` Manifests, `CA_RELINK_COOKIE`, `ServerUUID` Mount Leases, and Why Single-Replica Merge Waiting Stalls Queues](/blog/clickhouse-cas-part-write-relink-source-code-lifecycle/)** *(based on `CasPartWriteTxn.cpp`, `DataPartsExchange.cpp`, `Altinity/ClickHouse#2916`, and `Altinity/ClickHouse#2995`)*
3. **[Part 3 — Background Merges, Zero-Byte Mutations, the 18-Phase CAS Garbage Collector (`CasGc`), Multi-Node Lease Drift, and S3 Request Math](/blog/clickhouse-cas-merges-mutations-18-phase-gc-lifecycle/)** *(based on `CasGc.cpp`, `CasGcScheduler.cpp`, `Altinity/ClickHouse#2920`, and `Altinity/ClickHouse#2996`)*
4. **[Part 4 — What Actually Speeds Up `S3Queue` & CAS, What Regressed in Benchmarks, and Lessons from OpenObserve](/blog/clickhouse-cas-speedups-lessons-from-openobserve/)** *(based on `Altinity/ClickHouse#2534`, `#2542`, `#2800`, `#2969`, `#2974`, `#2980`, and `openobserve/openobserve#12121`, `#15296`, `#16396`, `#17201`)*

---

## Interactive D3 Timeline (`t=0 → t=9`): Watch Data Move Step by Step

Step through **`t=0` to `t=9`** below (or hit **Auto-Play**) to trace a single NDJSON file from `s3://ingest-bucket/` through `writer-0`, the synchronous **Materialized View**, **Data Part & Granule building**, the 4-step **CAS `PartWriteTxn`**, **ClickHouse Keeper**, and **3-phase zero-byte relink (`CA_RELINK_COOKIE`)** onto **`reader-0..M`**. Use the **Target Table Engine** dropdown at the top right to see how `ReplicatedMergeTree`, `ReplacingMergeTree`, `SummingMergeTree`, and `AggregatingMergeTree` change what happens at `t=2`, `t=3`, and `t=9`!

<div id="ch-cas-lifecycle-d3"></div>
<script defer src="/assets/js/clickhouse-cas-data-lifecycle-d3.js"></script>

---

## 0. ClickHouse Vocabulary Primer: What Is a "Part", a "Granule", a "Mark", and Where Does a Materialized View Kick In?

If you are coming to ClickHouse from PostgreSQL, MySQL, or Kafka (see [ClickHouse for Postgres People](/blog/clickhouse-for-postgres-people-warehouse-mergetree/) and [The MergeTree Mental Model](/blog/clickhouse-mergetree-mental-model/)), four terms trips up almost everyone at first. Let's demystify them before walking the network trace.

### 1. What Is a "Data Part" (and How Do You Read `202612_1_1_0`)?
In PostgreSQL, a table is a single mutable heap file where an `INSERT` appends a tuple to an 8 KiB page and updates B-Tree indexes in place. **ClickHouse never mutates rows in place.**

Instead, every batched `INSERT` (for example, `1,048,545` rows parsed from an `S3Queue` NDJSON file at **`t=3`**) creates a brand-new, **immutable mini-database** called a **Data Part**.

Every part has a four-component name:
```text
  202612  _    1     _    1     _    0
    |          |          |          |
Partition   Min Block  Max Block   Merge Level
(YYYYMM)     Number     Number     (0 = fresh insert,
                                    1+ = merged part)
```
- When `writer-0` inserts block `#1` into partition `202612`, the part is named **`202612_1_1_0`**.
- When `writer-1` inserts block `#2` into partition `202612`, the part is named **`202612_2_2_0`**.
- Later, at **`t=9`**, a background merge thread combines `202612_1_1_0` and `202612_2_2_0` into a new part named **`202612_1_2_1`** (spanning blocks `1..2` at merge level `1`), and atomically retires the two level-0 parts!
- Inside a Wide Data Part, **each column is stored in its own compressed file** (`ts.bin`, `tenant_id.bin`, `user_id.bin`, `payload.bin`), alongside small metadata and index files (`count.txt`, `columns.txt`, `checksums.txt`, `primary.idx`, `<col>.cmrk2`).

### 2. What Is a "Granule" (`8,192` Rows) and the Sparse Primary Index (`primary.idx`)?
Why can ClickHouse index 100 billion rows using only a few megabytes of RAM when a Postgres B-Tree index on 100 billion rows would take terabytes?
- Inside a Data Part, all rows are physically sorted on disk by your `ORDER BY` key—for example, `ORDER BY (tenant_id, event_type, ts)`.
- ClickHouse slices those sorted rows into logical chunks of **`8,192` rows** called **Granules** (`index_granularity = 8192`). A `1,048,545`-row part therefore contains only **128 granules**!
- Instead of indexing every single row, ClickHouse writes **only the first row's `ORDER BY` key from each 8,192-row granule** into **`primary.idx`** (the **Sparse Primary Index**).
- For 1 million rows, `primary.idx` has only **128 entries** (~4 KiB total!). Because it is so tiny:
  1. It stays pinned in RAM permanently.
  2. On an Altinity CAS disk (`metadata_type = cas`), `primary.idx` is **inlined directly inside the `.zst` Part Manifest**, so a Reader replica (`reader-0`) never even makes an S3 `GET` to load a part's primary index!

### 3. What Is a "Mark" (`.cmrk2`)?
When a query asks for `WHERE tenant_id = 'acme'`, binary-searching `primary.idx` in RAM tells ClickHouse: *"Matching rows can only exist in Granules 12 through 15."*
But how does ClickHouse jump straight to Granule 12 inside a ZSTD-compressed `payload.bin` file in S3?
- That is the job of the **Mark file (`payload.cmrk2`)**: a tiny lookup array indexed by granule number (`0..127`).
- Entry `#12` in `payload.cmrk2` stores two numbers:
  1. **`offset_in_compressed_file`**: the exact byte offset in `payload.bin` where the ZSTD compressed frame containing Granule 12 begins.
  2. **`offset_in_decompressed_block`**: the byte offset inside that decompressed ZSTD frame where Granule 12's first row starts.
- On CAS, small `.cmrk2` mark files are **also inlined inside the `.zst` Part Manifest**—allowing `reader-0` to compute the exact S3 byte range `Range: bytes=(256 + start)-(256 + end)` in memory with **zero** preliminary S3 requests!

### 4. Where Does a Materialized View (`MATERIALIZED VIEW`) Actually Kick In?
In PostgreSQL or Snowflake, a `MATERIALIZED VIEW` is a cached query result over an existing table that must be refreshed periodically (`REFRESH MATERIALIZED VIEW`).
**In ClickHouse, a Materialized View is an insert-time streaming trigger (`t=2` in the D3 timeline above):**
1. When `S3Queue` (`events_s3queue`) streams and parses `batch_0042.ndjson.zst` at **`t=1`**, `events_s3queue` itself **stores zero data on disk**—it is purely a streaming pipe!
2. At **`t=2`**, the instant `JSONEachRowRowInputFormat` finishes filling an in-memory `Block` of `1,048,545` rows, `PushingToViewsChain` intercepts that in-memory `Block` in RAM, executes the Materialized View's `SELECT` query (`mv_events`) **only against those `1,048,545` newly arrived rows**, and pushes the resulting `Block` into the target `ReplicatedMergeTree` table (`events_cas`), which builds the Data Part at **`t=3`**!
3. If you also attach a second Materialized View (`mv_events_hourly_rollup`) targeting a `SummingMergeTree` or `AggregatingMergeTree` table, that second MV **also fires synchronously at `t=2`** on the same in-memory `Block`, pre-aggregating `1,048,545` raw rows down to a few hundred summary rows before writing them to CAS!

---

## 1. The Big Picture: End-to-End Architecture Blueprint

Before zooming into individual C++ classes and S3 key formats, here is the entire lifecycle across the five subsystems (**Raw Ingest S3 Bucket**, **Writer Node `writer-0`**, **ClickHouse Keeper**, **Shared S3 CAS Pool**, and **Reader Node `reader-0`**):

```text
+===========================================================================================================+
|                                 ACT I: S3QUEUE CLAIM & NDJSON PARSING (writer-0)                          |
|                                                                                                           |
|  s3://ingest-bucket/events/2026-12-02/batch_0042.ndjson.zst                                               |
|       |                                                                                                   |
|       | 1. S3Queue lists object & claims ephemeral lock in Keeper:                                        |
|       |    /clickhouse/s3queue/<uuid>/processing/<file_hash>                                              |
|       v                                                                                                   |
|  ReadBufferFromS3 -> ZstdInflatingReadBuffer -> JSONEachRowRowInputFormat                                 |
|       |  • Splits on '\n', parses JSON keys into vectorized MutableColumns (IColumn arrays in RAM)        |
|       |  • Flushes 1,048,545-row Chunk into Materialized View (mv_events -> events_cas)                   |
|       v                                                                                                   |
|  ReplicatedMergeTreeSink -> MergedBlockOutputStream (tmp_insert_202612_1_1_0)                             |
|       |  • Sorts rows by ORDER BY (tenant_id, ts)                                                         |
|       |  • Slices into 8,192-row granules, builds primary.idx + .cmrk2 marks + ZSTD-compressed .bin files |
+===========================================================================================================+
                                                    |
                                                    v
+===========================================================================================================+
|                       ACT II: CAS OVERLAY & 4-STEP PART PUBLISH (Cas::PartWriteTxn)                       |
|                                                                                                           |
|  Phase A — In-Memory / Scratch Classification (ContentAddressedMetadataStorageTransaction):               |
|    +-- [Inline Class: file <= 1 MiB, total <= 16 MiB]                                                     |
|    |     count.txt, columns.txt, checksums.txt, serialization.json, primary.idx, small .cmrk2             |
|    |     -> Held in RAM buffer to be embedded directly inside the .zst Part Manifest! (0 blob objects)    |
|    +-- [Blob Class: large column .bin & large .cmrk2]                                                     |
|          ts.bin, tenant_id.bin, payload.bin                                                               |
|          -> Spilled to local scratch & hashed with cas_blob_hash (e.g. xxh3-128 -> a1b2c3d4...1728)       |
|                                                                                                           |
|  Phase B — Durable Publish to Shared S3 CAS Pool (PartWriteTxn::commit):                                  |
|    ① stageManifest (putIfAbsent, no HEAD):                                                                |
|        PUT s3://cas-pool/cas/manifests/writer-0/store/.../000001-000003/000001.zst                        |
|        (Contains sorted entry descriptors + banner-framed raw bytes of ALL inline files!)                 |
|    ② precommitAdd (+1 ref-log edge):                                                                      |
|        PUT s3://cas-pool/cas/ns/stream/<writer_life_id>/_log/000001-000003.zst                            |
|        (Records Precommit binding for part -> protects blobs against GC BEFORE step ③ starts!)            |
|    ③ putBlob Fan-Out (up to 64 parallel threads, 1 per unique BlobRef):                                   |
|        HEAD s3://cas-pool/blobs/xxh3/a1/a1b2c3d4...1728                                                   |
|          • If 404: PUT [256-byte padded JSON envelope + raw ZSTD column bytes]                            |
|          • If 200: GET blob-intents/.../<etag> -> if 404, adopt existing blob with 0 byte upload!         |
|    ④ promote (Precommit -> Committed):                                                                    |
|        PUT s3://cas-pool/cas/ns/stream/<writer_life_id>/_log/000001-000004.zst                            |
+===========================================================================================================+
                                                    |
                                                    v
+===========================================================================================================+
|                         ACT III: CLICKHOUSE KEEPER COMMIT & REPLICATION QUEUE                             |
|                                                                                                           |
|  1. Writer commits ReplicatedMergeTree transaction in Keeper:                                             |
|       • Checks /blocks/<block_dedup_hash> (idempotent deduplication if S3Queue retries)                   |
|       • Allocates /block_numbers/202612/block-000001 -> canonical part name `202612_1_1_0`                |
|         (If provisional name differed, CAS runs moveRefExact in ref-log: 1 ref record, 0 blob/manifest IO)|
|       • Creates /replicas/writer-0/parts/202612_1_1_0                                                     |
|       • Appends /log/log-000001: { type: GET_PART, new_part_name: "202612_1_1_0", source: "writer-0" }    |
|  2. S3Queue marks NDJSON file done in Keeper:                                                             |
|       • Moves /clickhouse/s3queue/<uuid>/processing/<hash> -> /processed/<hash>                           |
+===========================================================================================================+
                                                    |
                                  (Keeper watch wakes reader-0 queue)
                                                    v
+===========================================================================================================+
|                  ACT IV: READER ZERO-BYTE RELINK (CA_RELINK_COOKIE) & SELECT QUERY (reader-0)             |
|                                                                                                           |
|  A. 3-Phase Fetch-by-Relink (DataPartsExchange.cpp):                                                      |
|       reader-0 ---> GET part "202612_1_1_0" (cas_pool_uuid=<uuid>, cas_capabilities=relink_confirm)       |
|       writer-0 ---> HTTP 200 (Cookie: cas_relink=part_manifest_v2, cas_source_token=<tok>)                |
|                     Body: ONLY the .zst manifest bytes (a few KiB — ZERO column .bin bytes transferred!)  |
|       • [T1 Publish]: reader-0 adopts entry list by evidence (0 blob HEADs!), writes its own manifest     |
|                       under cas/manifests/reader-0/..., appends Precommit (+1) to its own ref-log         |
|       • [T2 Confirm]: reader-0 POSTs cas_confirm=<tok> to writer-0; writer-0 does 1 GET on                |
|                       gc/server-roots/writer-0/mount to prove its ServerUUID still owns the mount lease   |
|       • [T3 Promote]: reader-0 promotes ref in its ref-log, caches decoded manifest in RAM,               |
|                       and registers /replicas/reader-0/parts/202612_1_1_0 in Keeper                       |
|                                                                                                           |
|  B. Serving `SELECT ... FROM events_cas WHERE tenant_id = 'acme' AND ts >= ...` on reader-0:              |
|       1. ManifestDecodeCache (128 MiB) & CachedPartFolderAccess (64 MiB) already hold count.txt,          |
|          columns.txt, checksums.txt, primary.idx, and small .cmrk2 marks in RAM -> 0 S3 metadata GETs!    |
|       2. Primary key & mark pruning identifies matching granules -> byte range [mark_offset, mark_end)    |
|       3. Ranged GET `Range: bytes=(256 + mark_offset)-(256 + mark_end - 1)` directly against              |
|          s3://cas-pool/blobs/xxh3/a1/a1b2c3d4...1728 (fixed 256-byte envelope offset, no header parse!)   |
+===========================================================================================================+
```

---

## 2. Master End-to-End Sequence Diagram

This sequence diagram traces every network call across all five participants from the moment `batch_0042.ndjson.zst` lands in the raw ingest bucket to the moment `reader-0` serves a `SELECT` query:

```mermaid
sequenceDiagram
    autonumber
    participant IngestS3 as Raw Ingest S3 Bucket<br/>(s3://ingest-bucket)
    participant Keeper as ClickHouse Keeper<br/>(3-Node Raft Consensus)
    participant Writer as Writer Instance (writer-0)<br/>S3Queue + ReplicatedMergeTree
    participant CASPool as Shared S3 CAS Pool<br/>(s3://cas-pool)
    participant Reader as Reader Instance (reader-0)<br/>ReplicatedMergeTree

    rect rgba(70, 130, 180, 0.12)
    Note over IngestS3,Writer: ACT I — S3Queue File Discovery, Keeper Claim & Streaming NDJSON Parse
    Writer->>IngestS3: LIST s3://ingest-bucket/events/2026-12-02/
    IngestS3-->>Writer: batch_0042.ndjson.zst
    Writer->>Keeper: Check /s3queue/<id>/processed & create ephemeral /s3queue/<id>/processing/<hash>
    Keeper-->>Writer: Claimed!
    Writer->>IngestS3: Streaming GET batch_0042.ndjson.zst (ReadBufferFromS3 -> ZstdInflatingReadBuffer)
    Note over Writer: JSONEachRowRowInputFormat parses lines into IColumn vectors (1,048,545 rows/Chunk)<br/>Materialized View sorts by ORDER BY, slices 8,192-row granules, compresses .bin columns
    end

    rect rgba(60, 179, 113, 0.14)
    Note over Writer,CASPool: ACT II — Cas::PartWriteTxn (4-Step Durable Publish to S3 CAS Pool)
    Note over Writer: Phase A Overlay: Pack files <= 1 MiB (count.txt, columns.txt, primary.idx) as Inline<br/>Hash large column .bin files with XXH3-128 / SHA-256 into local scratch
    Writer->>CASPool: Step 1 (stageManifest): PUT cas/manifests/writer-0/.../000001.zst (If-None-Match: *)<br/>Includes sorted BlobRefs + raw inline file bytes!
    Writer->>CASPool: Step 2 (precommitAdd): PUT cas/ns/stream/<writer_life>/_log/<txn1>.zst (+1 Precommit edge)
    par Step 3: Parallel Blob Fan-Out (64 threads, 1 per unique BlobRef)
        Writer->>CASPool: HEAD blobs/xxh3/a1/a1b2...1728
        alt 404 Absent
            Writer->>CASPool: PUT blobs/xxh3/a1/a1b2...1728 (256-byte JSON header + raw ZSTD column bytes)
        else 200 Present (Dedup hit)
            Writer->>CASPool: GET blob-intents/xxh3/a1/a1b2...1728/etag/<tag> (404 -> Adopt with 0-byte upload!)
        end
    end
    Writer->>CASPool: Step 4 (promote): PUT cas/ns/stream/<writer_life>/_log/<txn2>.zst (Precommit -> Committed)
    end

    rect rgba(240, 173, 78, 0.16)
    Note over Keeper,Writer: ACT III — ClickHouse Keeper Commit (Table Control Plane)
    Writer->>Keeper: Multi-txn: check /blocks/<dedup_hash>, allocate /block_numbers/202612/block-000001,<br/>create /replicas/writer-0/parts/202612_1_1_0, append /log/log-000001 (GET_PART 202612_1_1_0)
    Writer->>Keeper: Commit S3Queue file: /s3queue/<id>/processing/<hash> -> /processed/<hash>
    Keeper-->>Reader: Watch notification on /log: new entry GET_PART 202612_1_1_0 (source: writer-0)
    end

    rect rgba(140, 110, 210, 0.14)
    Note over Writer,Reader: ACT IV — Reader 3-Phase Fetch-by-Relink (CA_RELINK_COOKIE — Zero Data Bytes!)
    Reader->>Writer: Interserver HTTP GET part 202612_1_1_0<br/>(cas_pool_uuid=<uuid>, cas_capabilities=relink_confirm)
    Writer->>CASPool: Resolve committed manifest bytes + confirm token from SAME view (Gate 3)
    Writer-->>Reader: HTTP 200 OK (Cookie: cas_relink=part_manifest_v2, cas_source_token=<tok>)<br/>Body: ONLY .zst manifest bytes (few KiB, 0 column .bin bytes!)
    Reader->>CASPool: Phase T1 (Publish +1): stageManifest under cas/manifests/reader-0/... + precommitAdd (+1)
    Reader->>Writer: Phase T2 (Confirm): POST cas_confirm=<tok>
    Writer->>CASPool: confirmExactRef (Gate 5): 1 GET on gc/server-roots/writer-0/mount (verifies ServerUUID lease)
    Writer-->>Reader: Cookie: cas_confirm_answer = yes
    Reader->>CASPool: Phase T3 (Promote): PUT cas/ns/stream/<reader_life>/_log/<txn>.zst (Precommit -> Committed)
    Reader->>Keeper: Register /replicas/reader-0/parts/202612_1_1_0
    end

    rect rgba(60, 179, 113, 0.12)
    Note over CASPool,Reader: ACT V — Serving a SELECT Query on reader-0
    Note over Reader: Read primary.idx, count.txt, columns.txt & small marks from RAM ManifestDecodeCache (0 S3 GETs!)<br/>Prune granules -> compute exact byte range [mark_offset, mark_end)
    Reader->>CASPool: Ranged GET blobs/xxh3/a1/a1b2...1728<br/>Header: Range: bytes=(256 + mark_offset)-(256 + mark_end - 1)
    CASPool-->>Reader: Matching compressed column granules (cached on local NVMe for subsequent queries)
    end
```

---

## 3. Act I: How `S3Queue` Claims the File and Parses NDJSON into Columnar Blocks

Suppose your ingestion pipeline writes compressed NDJSON (newline-delimited JSON, `JSONEachRow`) batches into `s3://ingest-bucket/events/2026-12-02/batch_0042.ndjson.zst`, and your **Writer** nodes define an `S3Queue` engine table wired to a `ReplicatedMergeTree` table via a Materialized View:

```sql
-- 1. The S3Queue streaming table (created ONLY on Writer replicas)
CREATE TABLE default.events_s3queue
(
    ts         DateTime64(3, 'UTC'),
    tenant_id  LowCardinality(String),
    event_type LowCardinality(String),
    user_id    UInt64,
    payload    String
)
ENGINE = S3Queue(
    'https://ingest-bucket.s3.us-east-1.amazonaws.com/events/*/*.ndjson.zst',
    'JSONEachRow',
    'zstd'
)
SETTINGS
    mode = 'unordered',
    keeper_path = '/clickhouse/s3queue/events_v1',
    s3queue_processing_threads_num = 8;

-- 2. The target ReplicatedMergeTree table backed by the shared CAS disk
CREATE TABLE default.events_cas
(
    ts         DateTime64(3, 'UTC'),
    tenant_id  LowCardinality(String),
    event_type LowCardinality(String),
    user_id    UInt64,
    payload    String
)
ENGINE = ReplicatedMergeTree('/clickhouse/tables/{shard}/events_cas', '{replica}')
PARTITION BY toYYYYMM(ts)
ORDER BY (tenant_id, event_type, ts)
SETTINGS storage_policy = 'cas_s3_policy';

-- 3. The Materialized View that bridges S3Queue -> events_cas
CREATE MATERIALIZED VIEW default.mv_events TO default.events_cas AS
SELECT ts, tenant_id, event_type, user_id, payload
FROM default.events_s3queue;
```

### Step-by-Step Inside the Writer's NDJSON Parser (`JSONEachRowRowInputFormat`)

Here is what happens inside `writer-0` from the millisecond `S3Queue` spots `batch_0042.ndjson.zst`:

```mermaid
flowchart LR
    subgraph S3Ingest["1. S3 Streaming Input"]
        S3Obj["s3://ingest-bucket/.../batch_0042.ndjson.zst<br/>Raw compressed JSON lines"]
        ReadBuf["ReadBufferFromS3<br/>(Async HTTP stream)"]
        ZstdBuf["ZstdInflatingReadBuffer<br/>(Decompresses stream in RAM)"]
        S3Obj --> ReadBuf --> ZstdBuf
    end

    subgraph Parser["2. JSONEachRowRowInputFormat"]
        LineSplit["Line & Key Scanner<br/>Matches JSON fields to table header:<br/>ts, tenant_id, event_type, user_id, payload"]
        ColVec["Vectorized MutableColumns (in RAM)<br/>• ColumnDateTime64 (ts)<br/>• ColumnLowCardinality (tenant_id)<br/>• ColumnUInt64 (user_id)<br/>• ColumnString (offsets + chars)"]
        ZstdBuf --> LineSplit --> ColVec
    end

    subgraph MVPipeline["3. Materialized View & MergeTree Part Builder"]
        BlockFlush["Emit Block / Chunk<br/>(every max_insert_block_size = 1,048,545 rows)"]
        Sort["Sort Block by ORDER BY<br/>(tenant_id, event_type, ts)"]
        Granules["Slice into 8,192-row Granules<br/>• First row of each granule -> primary.idx<br/>• Compressed block offsets -> .cmrk2<br/>• ZSTD-compress column slices -> .bin"]
        ColVec --> BlockFlush --> Sort --> Granules
    end
```

1. **Streaming Decompression (`ReadBufferFromS3` $\rightarrow$ `ZstdInflatingReadBuffer`)**:
   `ObjectStorageQueueSource` does **not** download `batch_0042.ndjson.zst` to local disk first. It opens a streaming HTTP `GET` via `ReadBufferFromS3` and pipes the bytes directly through `ZstdInflatingReadBuffer` in memory.
2. **Row-to-Column Pivoting in `JSONEachRowRowInputFormat`**:
   - Each JSON line (`{"ts":"2026-12-02 16:00:01.123","tenant_id":"acme","event_type":"login","user_id":9912,"payload":"..."}`) is scanned without building a heavyweight DOM tree for the whole file.
   - As each key is matched against the table's column index map (caching the field order when consecutive JSON lines share the same key layout), the value is parsed directly into the target column's contiguous C++ vector (`MutableColumn`):
     - `ts` $\rightarrow$ appended as an `Int64` millisecond tick into `ColumnDecimal<DateTime64>::Container` (contiguous 8-byte array).
     - `tenant_id` & `event_type` $\rightarrow$ dictionary-encoded on the fly into `ColumnLowCardinality` (a reverse hash index + compact `UInt8`/`UInt16` index array).
     - `user_id` $\rightarrow$ appended as a raw 8-byte integer into `ColumnVector<UInt64>`.
     - `payload` $\rightarrow$ bytes appended to `ColumnString::Chars` with end-offset pushed to `ColumnString::Offsets`.
3. **Flushing a `Block` into the Materialized View**:
   - Once the in-memory vectors accumulate `max_insert_block_size` rows (default `1,048,545` rows) or reach EOF, `JSONEachRowRowInputFormat` freezes the columns into an immutable `Chunk` and pushes it into the Materialized View pipeline (`PushingToViewsChain` $\rightarrow$ `ReplicatedMergeTreeSink`).
4. **Sorting, Granule Slicing, and Compression (`MergedBlockOutputStream`)**:
   - `ReplicatedMergeTreeSink` splits the block by `PARTITION BY toYYYYMM(ts)` (e.g., partition `202612`).
   - It sorts the block in memory by the `ORDER BY` key `(tenant_id, event_type, ts)`.
   - `MergeTreeDataPartWriterWide` slices the sorted rows into **`8,192`-row granules** (`index_granularity = 8192`):
     - The first `(tenant_id, event_type, ts)` tuple of every 8,192-row granule is written to **`primary.idx`** (the sparse primary index).
     - For each column (`ts`, `tenant_id`, `event_type`, `user_id`, `payload`), granules are packed into compressed frames (64 KiB–1 MiB each) using ZSTD or LZ4 to produce **`<column>.bin`**, while the `(compressed_frame_offset, uncompressed_granule_offset)` pairs are recorded in **`<column>.cmrk2`** (or embedded marks).
     - Metadata summary files are generated: **`count.txt`** (total rows), **`columns.txt`** (column names & types), **`checksums.txt`** (file sizes and hashes), **`serialization.json`**, and **`default_compression_codec.txt`**.

---

## 4. Act II: How the Writer Stores the Part in S3 with CAS (`Cas::PartWriteTxn`)

On a traditional object-storage disk (`metadata_type = plain` or `local`), writing a single Wide `MergeTree` part with 20 columns uploads **45+ separate S3 objects** (`count.txt`, `columns.txt`, `checksums.txt`, `primary.idx`, 20 `.cmrk2` files, 20 `.bin` files). At high ingest rates, that tiny-file `PUT` storm dominates your S3 bill and latency.

In Altinity ClickHouse's **Content-Addressed Storage (`metadata_type = cas`)**, `MergedBlockOutputStream` writes into an eager transaction overlay (`ContentAddressedMetadataStorageTransaction` backed by `Cas::PartWriteTxn` in `src/Disks/DiskObjectStorage/MetadataStorages/ContentAddressed/Pool/CasPartWriteTxn.cpp`).

### Phase A: The Inline-vs-Blob Split (Nothing Written to S3 Yet)

As `MergeTreeDataPartWriterWide` calls `writeFile()` for each file in the part, the CAS transaction overlay immediately classifies the file into one of **two placement classes**:

```mermaid
flowchart TD
    WriteCall["MergeTreeDataPartWriterWide calls writeFile(path, bytes)"]
    --> Classify{"Size & Placement Check<br/>file_size <= 1 MiB (cas_inline_max_file_size_bytes)<br/>AND total_inline <= 16 MiB (cas_inline_max_part_bytes)?"}

    Classify -- "YES: Small Metadata, Index & Mark Files" --> InlineBuf["Placement::Inline (Held in RAM Buffer)<br/>• count.txt (~10 B)<br/>• columns.txt (~200 B)<br/>• checksums.txt (~1.5 KiB)<br/>• serialization.json (~150 B)<br/>• primary.idx (~4 KiB)<br/>• small <col>.cmrk2 (~512 B)<br/>⚡ NEVER uploaded as separate S3 objects!<br/>Packed into the raw payload tail of the .zst Part Manifest!"]

    Classify -- "NO: Large Column Data (.bin) & Oversized Index/Marks" --> BlobStage["Placement::Blob (Spilled to Local Scratch / Staging)<br/>• ts.bin, tenant_id.bin, user_id.bin, payload.bin<br/>• Stream-hashed on the fly using cas_blob_hash:<br/>  - cityhash128 (ch128)<br/>  - xxh3-128 (xxh3)<br/>  - sha256<br/>-> Produces BlobRef = (algo, 128/256-bit digest)"]
```

Look at what this split achieves:
- **Zero separate S3 `PUT`s for small files**: `count.txt`, `columns.txt`, `checksums.txt`, `primary.idx`, and small `.cmrk2` files are packed directly into the **Part Manifest** (`cas_part_manifest`).
- **Content-addressed column blobs**: Every large column `.bin` file is identified purely by `BlobRef = (BlobHashAlgo, digest)` and maps to the deterministic S3 key:
  ```text
  s3://cas-pool/blobs/<algo>/<hex[0:2]>/<hex>
  ```
  For example, a `payload.bin` column whose `xxh3-128` digest is `a1b2c3d4e5f60708b1c2d3e4f5061728` always lives at:
  ```text
  s3://cas-pool/blobs/xxh3/a1/a1b2c3d4e5f60708b1c2d3e4f5061728
  ```

### Anatomy of the Two S3 Data Objects: `cas_part_manifest` and `cas_blob`

Both manifests and blobs use Antalya's self-describing `PayloadHybrid` envelope format (`src/Disks/DiskObjectStorage/MetadataStorages/ContentAddressed/Formats/`):

```text
+-----------------------------------------------------------------------------------+
| 1. PART MANIFEST (.zst compressed)                                                |
|    Key: cas/manifests/<srid>/store/<xx>/<table_uuid>@cas@/<epoch>-<seq>/000001.zst|
+-----------------------------------------------------------------------------------+
| {"type":"cas_part_manifest","v":2}                                                |
| {"ref":"1-3-1","root_namespace_id":"writer-0/store/3f2/3f2a...@cas@","digest":..} |
| {"path":"checksums.txt","placement":"inline","inline_offset":0,"size":1420}       |
| {"path":"columns.txt","placement":"inline","inline_offset":1420,"size":184}       |
| {"path":"count.txt","placement":"inline","inline_offset":1604,"size":7}           |
| {"path":"payload.bin","placement":"blob","algo":"xxh3","hash":"a1b2...1728",      |
|  "blob_header_len":256,"blob_size":14892031}                                      |
| {"path":"primary.idx","placement":"inline","inline_offset":1611,"size":3840}      |
| ... (entries strictly sorted by path) ...                                         |
| {"n":14}                                                                          |
| --- RAW INLINE PAYLOAD ZONE ---                                                   |
| [raw bytes of checksums.txt][raw bytes of columns.txt][raw bytes of count.txt]... |
+-----------------------------------------------------------------------------------+

+-----------------------------------------------------------------------------------+
| 2. CONTENT-ADDRESSED BLOB (uncompressed envelope, raw ZSTD column bytes at +256)  |
|    Key: blobs/xxh3/a1/a1b2c3d4e5f60708b1c2d3e4f5061728                            |
+-----------------------------------------------------------------------------------+
| Bytes [0..255] (Fixed 256-byte blob_header_len, ASCII-space padded, ends in '\n'):|
|   {"type":"cas_blob","v":1,"algo":"xxh3","hash":"a1b2...","size":14892031}      \n|
| Bytes [256..14892286] (Exact raw bytes of payload.bin):                           |
|   [MergeTree compressed column frames — directly readable via Range: bytes=256-..]|
+-----------------------------------------------------------------------------------+
```

Notice that **256-byte fixed offset (`blob_header_len = 256`)** on `cas_blob`: because the JSON header is padded with ASCII spaces to exactly 256 bytes, a reader never has to fetch and parse the header first to find where `payload.bin` starts—byte `0` of `payload.bin` is always byte `256` of the S3 object!

### Phase B: The Strict 4-Step Durable Publish Order (`PartWriteTxn`)

When `MergedBlockOutputStream` finishes writing the part files and calls `commit()`, `Cas::PartWriteTxn` executes four steps in a **strict causal order**:

1. **Step 1 — `stageManifest` (`PUT If-None-Match: *`)**:
   - Mints a unique, non-reusable `ManifestRef = {writer_epoch, build_sequence, manifest_ordinal}`.
   - Validates the encoded manifest by decoding it with the reader's own decoder before sending a single byte over the network.
   - Uploads the `.zst` manifest (including all inlined files!) to `cas/manifests/<writer_srid>/<table_ns>/<epoch>-<seq>/<ordinal>.zst`.
2. **Step 2 — `precommitAdd` (Append `+1` Precommit Edge to Ref-Log)**:
   - Appends a `cas_ref_log` transaction to `cas/ns/stream/<life_id>/_log/<epoch>-<seq>.zst` recording a **`Precommit` (`+1`) reference** from the part name to the staged `ManifestRef`.
   - **Why Step 2 happens BEFORE Step 3 (`putBlob`)**: If a background Garbage Collection (`GC`) round starts folding the pool while the writer is uploading or adopting blobs, GC reads the ref-log and **already sees the `+1` precommit edge** protecting every `BlobRef` listed in that manifest!
3. **Step 3 — Parallel `putBlob` Fan-Out (`cas_blob_upload_pool_size = 64`)**:
   - The writer fans out one task per unique `BlobRef` across the 64-thread upload pool:
     - Sends a mandatory **`HEAD blobs/<algo>/<hex[0:2]>/<hex>`**.
     - **If `404` (Blob absent)**: Uploads `[256-byte envelope + column bytes]` in one `PUT` (or multipart upload), verifying the content digest on the stream before completing.
     - **If `200` (Blob already exists — deduplication hit!)**: Sends `GET blob-intents/<algo>/<hex[0:2]>/<hex>/<dialect>/<etag>` to check if GC has marked that specific incarnation for imminent deletion. If `404` (no deletion intent), the writer **adopts the existing blob with zero upload (`CASBlobBodyPutAvoided`)**!
4. **Step 4 — `promote` (Move Ref from `Precommit` $\rightarrow$ `Committed`)**:
   - Once all `BlobRef` tasks return `Materialized` proofs, `PartWriteTxn` appends a single ref-log record transitioning the part's ref from `Precommit` to `Committed` (and if the part is subsequently renamed from `tmp_insert_...` to its Keeper-assigned block number `202612_1_1_0`, it appends an atomic `Move` record `moveRefExact` in the same ref-log without touching the manifest or blobs).

---

## 5. Act III: What Role Does ClickHouse Keeper Play in Between?

A common misconception is that Content-Addressed Storage either replaces ClickHouse Keeper or uses Keeper to track blob reference counts like legacy `allow_remote_fs_zero_copy_replication` did. **Neither is true.**

Antalya's CAS design follows a strict separation of concerns:
- **ClickHouse Keeper owns the Table Control Plane** (file ingestion queues, insert block deduplication, monotonic part numbering, and replica queue notifications).
- **The S3 CAS Pool owns the Storage Data & Metadata Plane** (manifests, content-addressed blobs, per-replica ref-logs, mount-slot leases, and garbage collection).

```mermaid
flowchart TB
    subgraph KeeperRole["What ClickHouse Keeper Coordinates (Constant O(1) Metadata per Part)"]
        K1["1. S3Queue File Coordination<br/>/clickhouse/s3queue/events_v1/<br/>• /processing/&lt;hash&gt; (ephemeral lock while writer-0 parses NDJSON)<br/>• /processed/&lt;hash&gt; (marked done ONLY after MergeTree part commits)"]
        K2["2. Insert Block Deduplication<br/>/clickhouse/tables/shard1/events_cas/blocks/&lt;dedup_hash&gt;<br/>• If writer-0 crashes after committing the part but before marking S3Queue /processed,<br/>  the retry produces the same block hash -> Keeper deduplicates it as a no-op!"]
        K3["3. Monotonic Block Number Allocation<br/>/clickhouse/tables/shard1/events_cas/block_numbers/202612/block-000001<br/>• Assigns canonical part name 202612_1_1_0"]
        K4["4. Replica Part Roster & Replication Queue<br/>• /replicas/writer-0/parts/202612_1_1_0<br/>• /log/log-000001: GET_PART 202612_1_1_0 (source: writer-0)<br/>• Wakes reader-0..N ReplicatedMergeTreeQueue watches"]
        K1 --> K2 --> K3 --> K4
    end

    subgraph S3Role["What Lives Natively in S3 CAS Pool (NEVER in Keeper!)"]
        S1["1. Part File Lists & Inline Metadata<br/>cas/manifests/&lt;srid&gt;/.../*.zst"]
        S2["2. Per-Replica Part -> Manifest Bindings<br/>cas/ns/stream/&lt;life_id&gt;/_log/*.zst & _snap/*.zst"]
        S3["3. Content-Addressed Column Blobs & GC Deletion Intents<br/>blobs/&lt;algo&gt;/&lt;hex[0:2]&gt;/&lt;hex&gt; & blob-intents/..."]
        S4["4. Writer Mount Leases & GC Leadership<br/>gc/server-roots/&lt;srid&gt;/mount (ServerUUID lease) | gc/state | gc/hb"]
    end
```

### Why This Separation Matters: CAS vs. Legacy S3 Zero-Copy Replication

| Dimension | Legacy S3 Zero-Copy (`allow_remote_fs_zero_copy_replication = 1`) | Altinity ClickHouse CAS (`metadata_type = cas`) |
|---|---|---|
| **Where do file-level reference counts live?** | **In ClickHouse Keeper** (`/clickhouse/zero_copy/zero_copy_s3/<table_uuid>/<part>/<file>/<replica>`) — creating $O(\text{parts} \times \text{files} \times \text{replicas})$ znodes in Keeper RAM! | **Nowhere in Keeper.** Reachability is computed in S3 by `CasGc` folding `refs → manifests → blobs` (`gc/gen/...`). |
| **How many S3 objects are written per new part?** | **15–50+ S3 objects per part** (`count.txt`, `columns.txt`, `primary.idx`, every `.cmrk2`, every `.bin`). | **1 `.zst` manifest + $K$ large `.bin` blobs** (all small metadata, index, and small mark files are inlined inside the manifest!). |
| **Does Keeper take locks during merges or fetches?** | Yes (`/zero_copy_locks/<part>` in Keeper). | **No.** Relink uses a 3-phase S3 + interserver confirm handshake (`CA_RELINK_COOKIE`). |
| **Does Keeper memory scale with total S3 data volume?** | **Yes** — Keeper snapshots bloat to tens of gigabytes and crash the Raft cluster. | **No** — Keeper stores only the standard 1 znode per active part name (`/replicas/<r>/parts/<part_name>`). |

---

## 6. Act IV: How the Reader Instance Relinks (`CA_RELINK_COOKIE`) and Reads the Part

Now `writer-0` has committed `202612_1_1_0` in S3 and published `GET_PART 202612_1_1_0` into Keeper's `/log/log-000001`. How does **`reader-0`** (a stateless Spot reader replica serving user queries) make `202612_1_1_0` queryable and execute a `SELECT`?

### Part A: The 3-Phase Fetch-by-Relink Handshake (`DataPartsExchange.cpp`)

When `reader-0`'s `ReplicatedMergeTreeQueue` pulls `GET_PART 202612_1_1_0`, it invokes `DataPartsExchange::Fetcher` to fetch the part from `writer-0`:

1. **The Offer (`GET` part with `cas_pool_uuid` and `cas_capabilities=relink_confirm`)**:
   - `reader-0` sends an interserver HTTP request to `writer-0` listing the `cas_pool_uuid` of its writable CAS disk(s) and `cas_capabilities=relink_confirm`.
   - `writer-0` sees that `reader-0` is attached to the **exact same S3 CAS pool UUID**.
   - Instead of reading gigabytes of `.bin` files from S3 and streaming them over HTTP to `reader-0`, `writer-0` resolves its committed view of `202612_1_1_0` **once** (producing both the manifest bytes and a cryptographic/view `cas_source_token` from the same snapshot) and responds with:
     - Cookie: `cas_relink = part_manifest_v2` (`CA_RELINK_COOKIE`)
     - Cookie: `cas_source_token = <token>`
     - Cookie: `cas_pool_uuid = <matched_pool_uuid>`
     - HTTP Body: **Only the `.zst` manifest bytes** (typically `2–30 KiB` — **zero `.bin` column bytes cross the network!**).
2. **Phase T1 — Receiver Precommit (`+1` Seal Before Asking Sender)**:
   - `reader-0` decodes the entry list from the manifest body (ignoring `writer-0`'s namespace and `ManifestRef`).
   - `reader-0` stages its **own** manifest under `cas/manifests/reader-0/...` (carrying over all the inlined files and the `BlobRef` content hashes) and appends a **`Precommit` (`+1`)** record to its own ref-log (`cas/ns/stream/<reader_life_id>/_log/...`).
   - Notice: `reader-0` issues **zero `HEAD` or `GET` requests against the column blobs in S3**! It adopts them *by evidence* of `writer-0`'s live reference.
3. **Phase T2 — Sender Mount-Slot Confirmation (`confirmExactRef`)**:
   - Now that `reader-0`'s `+1` precommit edge is durable in S3, `reader-0` must verify one thing before promoting: *Was `writer-0` still the live, unfenced owner of `202612_1_1_0` at the moment `reader-0`'s `+1` landed, so no GC round could have condemned the blobs in between?*
   - `reader-0` sends `POST cas_confirm=<token>` to `writer-0`.
   - `writer-0` checks from memory that `202612_1_1_0` still points to the offered manifest, and performs **one `GET` on `s3://cas-pool/gc/server-roots/writer-0/mount`** to verify that the S3 mount slot still holds the lease written by `writer-0`'s own `ServerUUID` (`/var/lib/clickhouse/uuid`) and `writer_epoch`.
   - `writer-0` replies `cas_confirm_answer = yes`.
4. **Phase T3 — Receiver Promote**:
   - `reader-0` appends a `Promote` record (`Precommit` $\rightarrow$ `Committed`) to its own ref-log in S3, inserts the decoded manifest into its in-memory caches, and writes `/replicas/reader-0/parts/202612_1_1_0` in ClickHouse Keeper.

### Part B: How `reader-0` Executes a `SELECT` Query on the Relinked Part

Milliseconds after `T3` completes, a user query hits `reader-0`:

```sql
SELECT event_type, count()
FROM default.events_cas
WHERE tenant_id = 'acme'
  AND ts >= '2026-12-02 16:00:00'
GROUP BY event_type;
```

Here is the exact read path inside `reader-0` (`docs/en/antalya/cas/architecture/read-path.md`):

```mermaid
flowchart TD
    Query(["User SELECT arrives at reader-0<br/>WHERE tenant_id = 'acme' AND ts >= '2026-12-02 16:00:00'"])
    --> ResolveRef["1. In-Memory Ref Table Lookup<br/>part '202612_1_1_0' -> reader-0 ManifestId"]

    ResolveRef --> CacheLookup{"2. ManifestDecodeCache (128 MiB)<br/>& CachedPartFolderAccess (64 MiB)"}

    CacheLookup -- "Cache Hit (Warm from Relink / Prior Query)" --> ZeroS3Meta["⚡ ZERO S3 Requests for Metadata & Index!<br/>Served directly from RAM:<br/>• columns.txt, count.txt, checksums.txt<br/>• primary.idx (sparse primary key index)<br/>• small .cmrk2 mark files"]

    CacheLookup -- "Cold Miss (e.g. after restart)" --> OneGet["1 GET cas/manifests/reader-0/.../000001.zst<br/>Decodes all inline files + BlobRefs into ManifestDecodeCache"]
    OneGet --> ZeroS3Meta

    ZeroS3Meta --> Prune["3. Granule Pruning in RAM<br/>Binary-searches inlined primary.idx for (tenant_id='acme', ts>=...)<br/>-> Selects matching 8,192-row granules (e.g. Granules 12..15)<br/>-> Reads compressed byte offsets [offset_start, offset_end) from inlined .cmrk2"]

    Prune --> FSCache{"4. Local NVMe Filesystem Cache<br/>(DiskObjectStorageCache)"}

    FSCache -- "Cache Hit on Local NVMe" --> Decompress["Decompress ZSTD frames & execute vectorized GROUP BY"]

    FSCache -- "Cold Byte Range Miss" --> RangedGet["5. Direct Ranged S3 GET at Fixed 256-Byte Offset<br/>GET s3://cas-pool/blobs/xxh3/a1/a1b2c3d4...1728<br/>Header: Range: bytes=(256 + offset_start)-(256 + offset_end - 1)<br/>(Skips 256-byte cas_blob JSON envelope with 0 header parse!)"]
    RangedGet --> PopulateNVMe["Populate local NVMe cache & decompress ZSTD frames"] --> Decompress
```

Look at the S3 request math for `reader-0` when running that `SELECT`:
1. **Directory probes & metadata reads (`count.txt`, `columns.txt`, `checksums.txt`, `serialization.json`)**: **0 S3 requests** (inlined in the manifest, served from `ManifestDecodeCache` / `CachedPartFolderAccess` in RAM).
2. **Primary index & mark reads (`primary.idx`, small `<col>.cmrk2`)**: **0 S3 requests** (also inlined in the manifest and served from RAM!).
3. **Column data reads (`tenant_id.bin`, `event_type.bin`, `ts.bin`)**:
   - If the granules are already warm in `reader-0`'s local NVMe filesystem cache: **0 S3 requests**.
   - On a cold read: **1 ranged `GET` per queried column**, starting at exact byte offset `256 + mark_offset` (`blob_header_len + mark_offset`), fetching only the matching compressed granules!

---

## 7. How Different ClickHouse Table Engines Shape the Data Lifecycle & Storage in CAS

When you switch the **Target Table Engine** dropdown in the D3 timeline above, notice how the engine choice shapes three distinct moments in the lifecycle: **`t=2` (Materialized View transformation)**, **`t=3` (Initial Part creation)**, and **`t=9` (Background Merge compaction on CAS)**.

Here is how the six major ClickHouse engine families behave in an `S3Queue → CAS` architecture:

| Engine Type | Role in Lifecycle | What Happens at Insert (`t=1..t=5`) | What Happens at Background Merge (`t=9`) | Impact on Shared S3 CAS Pool (`1×`) |
|---|---|---|---|---|
| **`S3Queue`** *(Engine 1: Ingest Pipe)* | Stateless streaming file consumer (runs **only on Writers**, see [Loading Dock Fundamentals](/blog/clickhouse-s3queue-loading-dock-fundamentals/)) | Claims NDJSON file in Keeper (`/s3queue/.../processing`), streams & parses `JSONEachRow` into `1.04M`-row RAM `Block`, pushes to MVs, then marks `/processed`. | **No merges, no parts, 0 bytes stored.** If no Materialized View is attached to an `S3Queue` table, parsed rows are discarded! | Writes **nothing** to the CAS pool itself—only feeds attached Materialized Views. |
| **`ReplicatedMergeTree`** *(Engine 2: Raw Fact / Event Store)* | Primary immutable event/log table shared across all Writers and Readers | Writes a sorted, `8,192`-row-granulated Wide part (`202612_1_1_0`). Small metadata/index files inline into `.zst` manifest; large `.bin` columns upload as `XXH3-128` blobs. | Concatenates & merge-sorts multiple parts (`1_1_0` + `2_2_0` $\rightarrow$ `1_2_1`), producing large `~1 GiB` wide parts. All rows are preserved (unless expired by `TTL`). | Large column `.bin` blobs live **`1.00×`** in `blobs/xxh3/...`; Readers attach via `CA_RELINK_COOKIE` with `0` bytes copied. |
| **`ReplacingMergeTree(ver)`** *(Engine 3: Mutable Entities / Upserts)* | Deduplicating state table (users, assets, configurations, latest status) | **Does NOT check for existing keys on insert!** Writes a fast immutable part (`202612_1_1_0`) immediately—keeping insert throughput just as fast as `ReplicatedMergeTree`. | During background merge at `t=9`, rows sharing the same `ORDER BY` key collapse to the **single row with highest `ver`**. (Queries before merge can use `SELECT ... FINAL`). | Merged manifest points to compact, deduplicated `.bin` blobs; old unmerged blobs lose their ref edge (`-1`) and are reclaimed by the 18-phase CAS GC. |
| **`SummingMergeTree((cols))`** *(Engine 4: Metric & Billing Rollups)* | High-compression numeric counter rollup table (usually fed by a cascaded MV at `t=2`) | Pre-sums rows with identical `ORDER BY` keys **inside the `1.04M`-row RAM block at `t=3`** before writing the part—shrinking `1,048,545` raw events into a few thousand rows! | Sums numeric columns across parts for matching `ORDER BY` keys, keeping row counts proportional to unique dimension combinations rather than raw event volume. | Because rollup parts are often only `50 KiB–5 MiB`, **100% of their `.bin` column files often fit inside the `16 MiB` CAS inline manifest budget** (`0` separate blob objects in S3!). |
| **`AggregatingMergeTree`** *(Engine 5: Sketch & Quantile Rollups)* | Stores partial binary aggregate states (`AggregateFunction(uniq, UInt64)`, `quantileTDigestState`) | At **`t=2`**, the Materialized View runs `SELECT ..., uniqState(user_id) GROUP BY ...`. At **`t=3`**, the binary HyperLogLog / TDigest sketch states are written into `.bin` columns. | At **`t=9`**, background merge combines binary sketch states via `merge()` without ever touching the raw event table again! Readers query with `uniqMerge()`, `quantileTDigestMerge()`. | Ultra-compact `.bin` sketch blobs or fully inlined manifests; Reader rollup dashboards execute in `<10 ms` with almost zero S3 blob reads. |
| **`Hybrid` / Tiered (`tiered_cas`)** *(Engine 6: Local NVMe Hot + S3 CAS Cold)* | Multi-volume storage policy pairing local `*gd` NVMe SSD (`hot`) with S3 CAS (`cold`) (see [100 TB/Day Flow](/blog/clickhouse-100tb-day-cas-nvme-spot-data-flow/)) | With `perform_ttl_move_on_insert = false`, fresh parts commit at **`3 GB/s` on local NVMe** (avoiding S3 `PUT` latency on the hot ingest path) and replicate peer-to-peer over `:9010`. | Hot parts compact on fast local NVMe into `~1 GiB` wide parts, then age onto the **`1×` S3 CAS cold volume** via `TTL ts + INTERVAL 1 DAY TO VOLUME 'cold'`, where peers relink via `CA_RELINK_COOKIE`. | Gives you **local NVMe write/merge speed** for the first 24 hours + **`1.00×` S3 CAS deduplication** for days 2..33! *(See also [Hybrid Tables & Iceberg](/blog/clickhouse-full-text-index-hybrid-tables-iceberg/)).* |

---

## 8. Where Does the Performance Hit Happen? (`t=0 → t=9` Bottleneck & Mitigation Matrix)

When an engineer asks *"Where is the slow part in this pipeline?"*, the answer depends on which timestamp (`t=0..t=9`) you are looking at:

| Timestamp | Stage | Primary Hardware / Network Bottleneck | Symptom When Saturated | Production Fix / Architecture Lever |
|---|---|---|---|---|
| **`t=0`** | `S3Queue` Discovery & Keeper Claim | **Keeper Raft Write IOPS & S3 `LIST`** | High Keeper latency, `S3Queue` threads idle waiting on `/processing` znode locks | Never feed `< 1 MB` files into `S3Queue`. Batch upstream NDJSON files to **`50–250 MB` compressed** (`500k–2M` rows) and use [our S3Queue multi-node fanout & backlog drain tuning](/blog/clickhouse-s3queue-backlog-drain-optimizations/). |
| **`t=1`** | `JSONEachRow` Decompress & Parse | **Writer vCPU & Per-Thread RAM** | Writers at `95%+` CPU in `simdjson` / `readRow()`; or `Code: 241 (MEMORY_LIMIT_EXCEEDED)` | Bound `s3queue_processing_threads_num × max_insert_block_size` to fit writer RAM; use `LowCardinality(String)` for repeated string dimensions ([Tenant Tuning from Source](/blog/clickhouse-tenant-tuning-from-source/)). |
| **`t=2`** | Materialized View Execution | **Writer vCPU & Write Amplification (`N×` MVs)** | Insert latency scales linearly with the number of attached Materialized Views | Keep MVs lean (pre-aggregate with `-State` into `AggregatingMergeTree` / `SummingMergeTree`); avoid heavy multi-way `JOIN`s inside synchronous insert MVs. |
| **`t=3`** | Sort, 8,192-Row Granules & ZSTD | **Writer vCPU (`ORDER BY` sort + ZSTD) & Part Count** | `Code: 252 (TOO_MANY_PARTS)` if inserting tiny blocks faster than merges can compact | Keep `min_insert_block_size_rows = 1,048,545` so every insert writes one large, healthy level-0 part; choose low-cardinality leading `ORDER BY` keys for [15.2× ZSTD compression](/blog/clickhouse-compression-end-to-end-s3/). |
| **`t=4`** | CAS Phase A (Inline vs. Blob Split) | **Local Scratch Disk / RAM Inline Budget (`16 MiB`)** | On non-CAS S3 disks: 45+ S3 `PUT`s/part ([S3 API Storm](/blog/stopping-s3-api-storm-clickhouse-fleet/)) | CAS automatically packs files $\le 1\text{ MiB}$ (`count.txt`, `columns.txt`, `primary.idx`, small `.cmrk2`) into the `.zst` manifest, cutting S3 `PUT` count by **~85%**. |
| **`t=5`** | CAS Phase B (`PartWriteTxn` 4-Step S3 Publish) | **4 Sequential S3 Round-Trips (`~60–140 ms`)** | Direct-to-S3 inserts bottleneck on S3 conditional `PUT` latency under high concurrency | Use a `tiered_cas` policy with local `*gd` NVMe SSDs on the hot volume ([Eliminating the 125 MB/s gp3 `%iowait` Wall](/blog/clickhouse-ebs-iowait-illusion-125-mbs-gp3-wall/)) so inserts commit to NVMe first and age `1 GiB` merged parts to CAS. |
| **`t=6`** | ClickHouse Keeper Part Commit | **Keeper Raft `fsync` Latency** | `ZooKeeperHardwareException` or slow part commits if Keeper shares bursty disk | Run a dedicated 3-node On-Demand Keeper quorum on dedicated `gp3` volumes ([Cluster Topology & Keeper](/blog/clickhouse-cluster-topology-keeper/) and [Keeper Silence Alarm Design](/blog/clickhouse-keeper-silence-alarm-design/)). |
| **`t=7`** | Reader 3-Phase Relink (`CA_RELINK_COOKIE`) | **1 Interserver RTT + 2 S3 Ref-Log `PUT`s + 1 Mount `GET` (`~25–50 ms`)** | `CASRelinkConfirmRefusedSlotMoved` if writer's `/var/lib/clickhouse/uuid` changed across restart | Ensure deterministic 36-byte `/var/lib/clickhouse/uuid` via [`chinit` DynamoDB leases](/blog/chinit-lease-identity-ephemeral-fleet/) and trailing-whitespace tolerance ([`Altinity/ClickHouse#2995`](https://github.com/Altinity/ClickHouse/pull/2995)). |
| **`t=8`** | Reader `SELECT` Query Execution | **Cold S3 First-Byte Latency (`~15–35 ms`) on Uncached Blobs** | Cold range queries wait on S3 TTFB if `cas_cache` is missing or on slow `gp3` EBS | Mount `cas_cache` on bundled `*gd` **local NVMe instance-store SSDs (`1.8 GB/s`, `$0` EBS)** on Spot Readers ([100 TB/Day Spot + NVMe Readers](/blog/clickhouse-100tb-day-cas-nvme-spot-data-flow/)). |
| **`t=9`** | Background Merges & 18-Phase CAS GC | **Merge Decompress/Compress CPU & S3 GC `LIST`/`GET`s** | Queue stalls if single-replica merge waiting is enabled (`#2916`); redundant GC `GET`s on terminal mounts (`#2920`) | Let all replicas merge independently (CAS deduplicates output blobs by `XXH3-128` hash — [Part 2](/blog/clickhouse-cas-part-write-relink-source-code-lifecycle/)) and cache terminal mount ETags + per-round fold seals ([`Altinity/ClickHouse#2996`](https://github.com/Altinity/ClickHouse/pull/2996) — [Part 3](/blog/clickhouse-cas-merges-mutations-18-phase-gc-lifecycle/)). |

---

## 9. How Multiple Writers (`writer-0..N`) and Multiple Readers (`reader-0..M`) Work Together

In a production cluster handling **30–100 TB/day**, you never have just one Writer and one Reader—you have an elastic fleet of **multiple Writers (`writer-0..9`)** and **multiple Spot Readers (`reader-0..5`)** scaling horizontally in Auto Scaling Groups. Here is how they coordinate across the lifecycle, along with links to our existing deep-dive posts on each mechanism:

1. **Multi-Writer `S3Queue` Ingestion Without Collisions (`writer-0..N`)**:
   - Every Writer runs the `events_s3queue` table and its attached `mv_events` Materialized View pointing to the same `/clickhouse/s3queue/events_v1` path in ClickHouse Keeper.
   - How do 10 writers avoid parsing the same NDJSON file twice? Using Keeper hash-bucket shards and ephemeral `/processing` claims—covered in depth in **[S3Queue Loading Dock Fundamentals](/blog/clickhouse-s3queue-loading-dock-fundamentals/)**, **[S3Queue Multi-Node Ingest Fanout](/blog/s3queue-multi-node-ingest-fanout/)**, and **[S3Queue Backlog Drain Optimizations](/blog/clickhouse-s3queue-backlog-drain-optimizations/)**.
2. **Role-Scoped DDL: Why Readers (`reader-0..M`) and `backup-0` Never Pull From `S3Queue`**:
   - Both Writers and Readers are members of the same `ReplicatedMergeTree` table (`/clickhouse/tables/{shard}/events_cas`) and share the same `1×` S3 CAS pool.
   - However, **[`chinit`](https://github.com/stackgenhq/chinit)** renders **role-scoped DDL** at boot: `events_s3queue` and `mv_events` are created **only on `role = writer` nodes**!
   - `reader-0..5` and the cron-woken `backup-0` node create **only the `events_cas` (`ReplicatedMergeTree`) target table**. That guarantees Readers and Backup nodes never steal raw NDJSON files from Writers or burn query CPU parsing JSON—they simply receive committed parts via **`CA_RELINK_COOKIE` (`t=7`)** in ~25–50 ms! (See **[Spot Readers with Stable Identity](/blog/clickhouse-spot-readers-stable-identity/)** and **[The 22-Hour Sleeping Backup Replica](/blog/clickhouse-sleeping-backup-replica-chinit-cas/)**).
3. **Stable Mount Identities (`cas_server_root_id` & `ServerUUID`) Under Spot Churn**:
   - In CAS, each server replica owns a dedicated mount slot in S3: `s3://cas-pool/gc/server-roots/<cas_server_root_id>/mount`, leased by that server's persistent `/var/lib/clickhouse/uuid` (`ServerUUID`).
   - When an AWS Spot Reader (`reader-2`) or Spot Writer (`writer-4`) is reclaimed by EC2 and a replacement VM boots in the ASG, how does it reclaim `reader-2`'s CAS mount slot instead of orphaning it?
   - `chinit` uses a conditional DynamoDB lease table (`ch-node-claims`) to assign the replacement VM the recycled ordinal identity (`reader-2`) and a deterministic 36-byte `/var/lib/clickhouse/uuid` before `clickhouse-server` starts—covered in **[Lease-Based Identity for an Ephemeral Fleet](/blog/chinit-lease-identity-ephemeral-fleet/)**, **[Replicated Table Roster & Journal Bookmarks](/blog/clickhouse-replicated-table-roster-journal-bookmarks/)**, and **[Inside ClickHouse CAS C++ Internals](/blog/clickhouse-cas-cpp-internals-12h-30tb-soak/)**.

---

## 10. Summary Cheat-Sheet: Every Object Created Across the Pipeline

| Layer | Where It Lives | Key / Path Pattern | Lifecycle & Purpose |
|---|---|---|---|
| **Raw NDJSON Batch** | Ingest S3 Bucket | `s3://ingest-bucket/events/2026-12-02/batch_0042.ndjson.zst` | Streamed once by `S3Queue` on `writer-0` via `ReadBufferFromS3` + `JSONEachRowRowInputFormat` (`t=0..t=1`). |
| **`S3Queue` Claim** | ClickHouse Keeper | `/clickhouse/s3queue/events_v1/processing/<hash>` $\rightarrow$ `/processed/<hash>` | Prevents other `S3Queue` writers (`writer-1..N`) from double-ingesting the same NDJSON file (`t=0`, `t=6`). |
| **Small Part Files (`\le 1` MiB)** | **Inlined inside `.zst` Manifest** | `count.txt`, `columns.txt`, `checksums.txt`, `primary.idx`, small `.cmrk2` | **No separate S3 key.** Stored in the raw payload tail of `cas_part_manifest` (`t=4..t=5`). |
| **Large Column Files (`> 1` MiB)** | Shared S3 CAS Pool | `s3://cas-pool/blobs/<algo>/<hex[0:2]>/<hex>` | Immutable, content-hashed (`xxh3` / `ch128` / `sha256`). 256-byte padded JSON header + raw compressed `.bin` bytes. Shared `1.00×` across all writers and readers (`t=5`). |
| **Part Manifest** | Shared S3 CAS Pool | `s3://cas-pool/cas/manifests/<srid>/store/.../<epoch>-<seq>/<ord>.zst` | Immutable per-replica file list (`BlobRef` pointers + inline file payload bytes) (`t=5`, `t=7`). |
| **Per-Replica Ref-Log** | Shared S3 CAS Pool | `s3://cas-pool/cas/ns/stream/<life_id>/_log/<epoch>-<seq>.zst` | Mutable binding from logical part name (`202612_1_1_0`) to `ManifestRef` (`Precommit +1 → Committed`) (`t=5`, `t=7`). |
| **Server Mount Lease** | Shared S3 CAS Pool | `s3://cas-pool/gc/server-roots/<srid>/mount` | Renewed by each node's persistent `ServerUUID` (`/var/lib/clickhouse/uuid`). Verified in Relink Phase `T2` (`confirmExactRef`) (`t=7`). |
| **Replication Log & Part Roster** | ClickHouse Keeper | `/clickhouse/tables/<shard>/events_cas/log/log-000001` & `/replicas/<r>/parts/202612_1_1_0` | Triggers `reader-0..M` to run the 3-phase `CA_RELINK_COOKIE` handshake and tracks active part names per replica (`t=6..t=7`). |

Next in the **Lifecycle of Data in ClickHouse CAS** arc: **[Part 2 — Inside `Cas::PartWriteTxn`, `PayloadHybrid` Manifests, `CA_RELINK_COOKIE`, `ServerUUID` Mount Leases, and Why Single-Replica Merge Waiting Stalls Queues](/blog/clickhouse-cas-part-write-relink-source-code-lifecycle/)**.

