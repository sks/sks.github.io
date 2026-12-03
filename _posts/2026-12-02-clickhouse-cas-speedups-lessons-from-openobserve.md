---
layout: post
title: "Lifecycle of Data in ClickHouse CAS (Part 4): What Actually Speeds Up S3Queue & CAS, What Regressed in Benchmarks, and Lessons from OpenObserve"
date: 2026-12-02 16:00:00 -0800
series: "ClickHouse on AWS: Self-Managed from First Principles"
series_order: 52
mermaid: true
description: "An unbiased, PR-and-benchmark-backed engineering postmortem of what actually speeds up the ClickHouse S3Queue -> MergeTree -> CAS -> Reader pipeline: examining real experiments that regressed or were reverted (Altinity/ClickHouse#2969 byte-0 S3 streaming, #2534 16,000-key S3 SlowDown storms, #2916 3h merge waiting, #2920 gc/hb drift, and openobserve#15296 per-size-class bloom splits), what succeeded with measured stand numbers, and what still remains open in the C++ source."
image: /assets/images/diagrams/clickhouse/s3queue-ndjson-to-cas-reader-flow.svg
tags: [clickhouse, cas, antalya, openobserve, rust, cpp, s3, s3queue, performance, benchmarks, architecture]
permalink: /blog/clickhouse-cas-speedups-lessons-from-openobserve/
faqs:
  - question: "Why was streaming every CAS file to S3 staging from byte 0 reverted in Altinity/ClickHouse#2969?"
    answer: "In Altinity/ClickHouse#2969, commit 64305201b60 tested streaming every file to the staging backend from byte 0 before choosing inline vs. blob placement. Although it reduced writer-retained RAM for 64 small files to 25 KB, paired benchmarks on RustFS 1.0.6 with S3 staging showed that S3 GETs during a 1M-row text-index merge jumped from 818 to 3,095 (+278%), median merge duration doubled from 149.7s to 293.3s (+99%), mutation duration doubled from 146.6s to 288.9s (+97%), and peak tracked memory increased by 18–26%. It was reverted in commit 043e65856e1 in favor of holding files <= 1 MiB in RAM within a shared 16 MiB per-transaction budget and spilling only excess files to local temp."
  - question: "Why did batching 1,000 conditional blob deletes across 16 GC threads cause failures in Altinity/ClickHouse#2534?"
    answer: "In Altinity/ClickHouse#2534, sending 16 concurrent chunks of 1,000 conditional DeleteObjects keys put up to 16,000 keys/sec in flight against a single S3 prefix. On AWS S3 (eu-central-1), that exceeded the 3,500 write/s per-prefix limit, triggering 41,218 SlowDown (503) responses and throttling live Writer blob PUTs. On RustFS 1.0.6 (strict mode, which executes conditional batch deletes as a ~115 key/s serial loop), 1,000-key chunks took far longer than the 5-second cas_attempt_timeout_ms, causing 14 Aborted GC rounds and 3 expired mount leases. The fix requires capping total in-flight keys to ~1,750 and adapting chunk size dynamically from response latency."
  - question: "Why did OpenObserve reject splitting transposed Bloom Filters (.bf) by file size class in openobserve#15296?"
    answer: "OpenObserve's transposed Split-Block Bloom Filter (O2BF, openobserve#12121) lays out all M files in an hour bucket with a uniform num_blocks = B so that testing any query value across all M files requires only 1 footer fetch + 1 contiguous M x 32-byte S3 range GET. When openobserve#15296 proposed splitting an hour's files into power-of-two size classes to shrink .bf storage from 350 MiB to 38 MiB, maintainers rejected it because splitting into 14 size classes turned 1 S3 range GET per hour into 14 S3 range GETs per hour—trading cheap S3 storage bytes for an O(classes) query latency regression."
  - question: "What are the highest-confidence open C++ follow-ups in Altinity ClickHouse CAS right now?"
    answer: "Two surgical follow-ups explicitly identified in recent maintainer reviews: (1) PartFolderView::estimatedBytes() in PartFolderAccess.cpp currently returns 256 + manifest_size (where manifest_size is 0 on ref resolves), charging only 256 bytes against the 64 MiB cas_part_folder_cache even when the view retains a 16 MiB decoded inline manifest (flagged by @filimonov in #2969); and (2) S3ObjectStorage::removeObjectIfTokenMatchesImpl and removeObjectsIfExistImpl in S3ObjectStorage.cpp pass a literal 0 for elapsed_microseconds to system.blob_storage_log (flagged by @filimonov in #2534)."
---

When engineers look at a pipeline as rich as **`S3Queue → NDJSON → MergeTree → Content-Addressed Storage (CAS) → Reader SELECT`** (which we mapped in **[Part 1](/blog/clickhouse-s3queue-ndjson-to-antalya-cas-deep-dive/)**, **[Part 2](/blog/clickhouse-cas-part-write-relink-source-code-lifecycle/)**, and **[Part 3](/blog/clickhouse-cas-merges-mutations-18-phase-gc-lifecycle/)**), it is tempting to brainstorm a list of "obvious" optimizations:

- *"Why not stream every small CAS file to S3 staging from byte 0 so writers never hold 16 MiB of inline candidates in RAM?"*
- *"Why not batch 1,000 conditional blob deletes per `DeleteObjects` request across all 16 GC threads?"*
- *"Why not let only one hash-picked replica run merges while every other replica waits 3 hours?"*
- *"Why not stop pulsing `gc/hb` heartbeats when the GC leader is idle between rounds?"*
- *"In a transposed Bloom Filter matrix across files of different sizes, why not split files into size classes so small files aren't padded to the largest file's block count?"*

Every single one of those five ideas sounds great on a whiteboard. **And every single one of them was actually implemented, tested in PRs across `Altinity/ClickHouse` and `openobserve/openobserve`, and either reverted, rejected, or forced to be redesigned after real benchmarks exposed severe regressions!**

In **Part 4** of the **Lifecycle of Data in ClickHouse CAS** series, we take an **unbiased look at the git history and pull requests** of both **`Altinity/ClickHouse` (`antalya-26.8`)** and **`openobserve/openobserve`** to separate:
1. **Category A — What Was Tried and Reverted or Rejected (With the Real Stand Benchmark Numbers)**
2. **Category B — What Was Tried and Succeeded (Merged or Validated in Production)**
3. **Category C — What Genuinely Remains Open in the C++ Source Today (And What We Can Learn Across Both Engines)**

{% include chinit-callout.html %}

**Key takeaways**

- **On S3, request count and prefix rate limits beat almost every local byte-saving trick.** Streaming small files to S3 staging from byte 0 (`Altinity/ClickHouse#2969` commit `64305201b60`, reverted in `043e65856e1`) saved 37 MiB of writer RAM but increased S3 `GET`s by **`+278%`** and doubled merge duration (**`+99%`**). Splitting transposed Bloom Filters by size class (`openobserve#15296`, closed) saved 312 MiB of S3 storage but multiplied S3 `GET`s per hour by **`14×`**.
- **Unbounded parallelism against a shared S3 prefix backfires.** Sending 16 concurrent chunks of 1,000 conditional deletes (`Altinity/ClickHouse#2534`) hit AWS S3's 3,500 write/s prefix cap—causing **41,218 `SlowDown` (503) responses** that throttled live Writer `INSERT`s—and caused **14 `Aborted` GC rounds** on RustFS `strict` mode.
- **The optimizations that actually won are bounded, local-first, and protocol-aware:**
  - Spilling inline candidates $> 1\text{ MiB}$ to **local** temp files + a shared `16 MiB` per-transaction RAM budget + `shrink_to_fit()` (`#2969` & `#2980`: **`-77%` pre-commit RAM**).
  - Sizing blob upload buffers to `envelope + payload + 1 byte` (`269f1b317c4`: **`-66%` peak buffer allocation**).
  - Bounding GC ref-log read-ahead by listed keys + hourly orphan sweeps (`#2542` & `#2800`: **eliminated `2.4M` `404` `GET`s/day** on an 800-table production cluster).
  - Caching terminal mount ETags (`MountTerminalCache`) and per-round fold seals (`RoundFoldSealCache`) (`#2996`: **`5 → 1` `fold_seal` `GET`s on `FOLD`, `0` `GET`s on unchanged terminal mounts**).
  - OpenObserve's transposed `O2BF` Split-Block Bloom Filter (`#12121`: **`1` contiguous `M × 32`-byte S3 range `GET` per hour**), `O2PACK` multi-segment WAL packing, and unified 80% ratio-based node memory budget (`#17201`).
{: .key-takeaways}

---

## 1. Taxonomy of Optimizations: What Failed vs. What Won vs. What's Open

```mermaid
flowchart TB
    subgraph CatA["Category A: Tried & Reverted / Rejected (Proven Traps)"]
        A1["1. Byte-0 S3 Staging of Small Files<br/>(Altinity/ClickHouse#2969: 64305201b60 -> Reverted in 043e65856e1)<br/>S3 GETs: 818 -> 3,095 (+278%) · Merge time: 149.7s -> 293.3s (+99%)"]
        A2["2. Unthrottled 16 × 1,000 Conditional DeleteObjects<br/>(Altinity/ClickHouse#2534 4-Store Stand Benchmark)<br/>AWS S3: 41,218 SlowDown (503) · RustFS strict: 14 Aborted rounds"]
        A3["3. 3-Hour Hash-Picked Single-Replica Merges<br/>(Altinity/ClickHouse#2916 & ClickHouse#16240 -> Removed in #34215)<br/>3h queue stall if picked replica has SYSTEM STOP MERGES"]
        A4["4. Idle gc/hb Suppression (#2920) & Non-Atomic Mount Delete (#2919)<br/>Vernier drift triggers follower lease steals; epoch reset hazard"]
        A5["5. Per-Size-Class Split of Transposed Bloom Filters<br/>(openobserve/openobserve#15296 CLOSED/REJECTED)<br/>Saved 312 MiB disk, but turned 1 S3 GET/hr into 14 S3 GETs/hr"]
    end

    subgraph CatB["Category B: Tried & Succeeded (With Real Benchmark Numbers)"]
        B1["1. Local Spill >1 MiB + shrink_to_fit + 16 MiB Txn Budget (#2969, #2980)<br/>Pre-commit RAM for 64×600KB idx: 64.26 MiB -> 37.76 MiB -> 14.67 MiB (-77%)"]
        B2["2. Exact-Sized Blob Upload Buffers + 1 Byte (269f1b317c4)<br/>Stops WriteBufferFromS3 doubling: 900 KiB blob peak 2.77 MB -> 0.93 MB (-66%)"]
        B3["3. Listed-Key Bounded GC Read-Ahead + Hourly Orphan Sweep (#2542, #2800)<br/>Cut 2.4M 404 GETs/day (58% of leader GETs) to 2/round on 800-table cluster"]
        B4["4. Per-Request Windows, CasOwner Stop & Upload Pacing (#2970, #2974)<br/>KILL QUERY on 740 MB upload: 265s -> 1.0–2.5s"]
        B5["5. MountTerminalCache + RoundFoldSealCache (#2996) & ServerUUID (#2995)<br/>0 GETs on unchanged terminal mounts · fold_seal GETs 5->1 (FOLD), 2->1 (DEFER)"]
        B6["6. OpenObserve Transposed O2BF Bloom (#12121), 80% Ratio Memory Budget (#17201)<br/>& Dynamic Daily/Hourly Partition Classifier (#16396)"]
    end

    subgraph CatC["Category C: Genuinely Open C++ Follow-Ups & Cross-Engine Lessons"]
        C1["1. Fix PartFolderView::estimatedBytes() 256-byte undercount (PartFolderAccess.cpp)<br/>(Explicitly flagged by @filimonov in #2969 review)"]
        C2["2. Add Stopwatch elapsed_microseconds to S3 deletes (S3ObjectStorage.cpp:691,783)<br/>(Explicitly flagged by @filimonov in #2534 review)"]
        C3["3. Adaptive conditional batch delete chunking (1,750 in-flight cap + latency feedback)<br/>& generation-scoped owned-manifest set (#2534 & #2542 designs)"]
        C4["4. S3Queue MessageBrokerSchedulePool isolation & multi-file commit coalescing<br/>(Commits 952bce098b3, e2654a27966, c92dc7ad13b)"]
    end

    CatA --> CatB --> CatC
```

---

## 2. Category A: 5 Optimizations That Were Tried and Reverted or Rejected (And Why)

The most valuable lessons in systems engineering come from clean implementations that **failed on a real benchmark stand**. Here are five concrete cases from the git and PR history of `Altinity/ClickHouse` and `openobserve/openobserve`.

### Case A1: Streaming All CAS Part Files to Staging From Byte 0 (`Altinity/ClickHouse#2969` — Reverted in `043e65856e1`)

- **The Problem**: Rebuilding a full-text index (`05815_cas_text_index_rebuild_inline_budget`) writes hundreds of `.dct.idx` segment files that are individually smaller than `1 MiB` (`cas_inline_max_file_size_bytes`) but together exceed the `16 MiB` per-manifest inline budget (`cas_inline_max_part_bytes`), and holding all of them in RAM until `commit()` spikes writer memory.
- **What `@k-morozov` Tried First (Commit `64305201b60`, *"Stage CAS part files before choosing inline placement"*)**:
  Stream *every* file directly to the configured staging backend (`local` or `s3`) from the very first byte (`C3`), so the writer only retains `25,232` bytes in RAM for 64 small files, and then decide at `commit()` which files to read back into the manifest as inline vs. promote as blobs.
- **What the Stand Benchmark Showed (Why `043e65856e1` Reverted It)**:
  On RustFS 1.0.6, `@k-morozov` compared three commits across a 1-million-row text-index merge and `MATERIALIZE INDEX`:
  - **`C1`**: Commit-time 16 MiB manifest budget spill only
  - **`C2`**: Hold files in RAM until they cross `1 MiB`, then spill oversized candidates to a **local temporary file** (`1019b70dc00`)
  - **`C3` (Reverted)**: Stream every file to the staging backend from byte 0 (`64305201b60`)

| Operation (1M Rows, RustFS 1.0.6) | Staging Backend | `C1` (Budget Only) | `C2` (Spill to Local After 1 MiB) | `C3` (Full Byte-0 Streaming — **REVERTED**) |
|---|---|---:|---:|---:|
| **Merge two 500k-row parts (Peak RAM)** | `local` | `350.01 MiB` | **`256.42 MiB`** | `258.30 MiB` |
| **Merge two 500k-row parts (Peak RAM)** | `s3` | `368.01 MiB` | **`274.40 MiB`** | `324.18 MiB` (**`+18%` worse!**) |
| **`MATERIALIZE INDEX` 1M-row part (Peak RAM)** | `s3` | `342.52 MiB` | **`248.77 MiB`** | `309.67 MiB` (**`+25%` worse!**) |
| **Median Merge Duration (`s3` staging)** | `s3` | — | **`149.7 s`** | `293.3 s` (**`+99%` slower!**) |
| **Median Mutation Duration (`s3` staging)** | `s3` | — | **`146.6 s`** | `288.9 s` (**`+97%` slower!**) |
| **Proxy-Traced S3 `GET` Requests During Merge** | `s3` | — | **`818 GETs`** | `3,095 GETs` (**`+278%` more GETs!**) |

- **The Lesson**: During index construction, MergeTree reads back intermediate index segments it just wrote. Streaming small files to S3 from byte 0 turned in-memory buffer reads into **2,277 extra S3 `GET` round-trips** and allocated heavy S3 client read/write buffers that *increased* peak RAM by 50 MiB!
- **What Won Instead (`#2969` + `#2980`)**: Keep small files in RAM up to a **shared 16 MiB per-transaction inline writer budget** (`#2980`), spill to **local temporary files** (never S3!) only when a single file exceeds `1 MiB` or the transaction's 16 MiB RAM budget is exhausted, call `shrink_to_fit()` on finalize (`ba9a6103321`), and release the staging buffer as soon as inline placement takes ownership (`291e93504df`).

---

### Case A2: Unthrottled 1000-Key Conditional Batch `DeleteObjects` Across 16 GC Threads (`Altinity/ClickHouse#2534`)

- **The Problem**: In Phase 12 (`pending_deletes`), `CasGc` previously issued 1 single-key conditional `DeleteObject` (`If-Match: <etag>`) per condemned blob.
- **What `#2534` Tried**: Group condemned blobs by shard and send S3 `DeleteObjects` batches of up to **`1,000` keys per request** (each with its own `<ETag>` condition) across `cas_gc_io_concurrency = 16` parallel threads (`16 × 1,000 = 16,000` keys in flight simultaneously).
- **What `@filimonov`'s 4-Store Stand Benchmark Showed ([`#2534#issuecomment-7359041306`](https://github.com/Altinity/ClickHouse/pull/2534#issuecomment-7359041306))**:

| Object Store Stand (38,800 Condemned Blobs) | Chunk Size × 16 Threads | What Happened |
|---|---|---|
| **AWS S3 (`eu-central-1`, new bucket)** | `1,000` keys × 16 | `pending_deletes` dropped from `189 s → 66 s`, **BUT** sending 15,000 keys in 1 second blew past S3's **3,500 write/s per-prefix limit**: S3 returned **41,218 `SlowDown` (503) errors** and **throttled 3 live Writer blob `PUT`s** in the same seconds! |
| **RustFS 1.0.7 (`relaxed`)** | `1,000` keys × 16 | **Slower than single-key control** (`8.3 s` vs `6.9 s` per 1,000 blobs); **2.4M keys timed out**; live Writer `INSERT` throughput dropped by **`-19%`**. |
| **RustFS 1.0.6 (`strict`)** | `1,000` keys × 16 | RustFS executes conditional batch delete as a serial per-key fsync loop (`~115 keys/s` total). 16,000 keys in flight exceeded the 5s `cas_attempt_timeout_ms`, causing **14 `Aborted` GC rounds, 4.6M timed-out keys, 184,435 wasted intent `PUT` retries (412), and 3 expired mount leases**! |
| **RustFS 1.0.6 (`strict`)** | **`32` keys × 16** (`512` keys in flight) | `512 / 115 = 4.5 s < 5 s` attempt timeout $\rightarrow$ **0 aborted rounds, 0 failed chunks!** |

- **The Lesson**: Multiplying `cas_gc_io_concurrency (16)` by `1,000 keys/job` made the GC delete fan-out **1,000× heavier per job**, starving both the object store and live Writers.
- **What `@filimonov` Designed as the Fix**:
  1. **Cap total keys in flight across all threads to `1,750`** (half of S3's 3,500/s prefix limit, leaving the other half for live Writers)—so at concurrency 16, each chunk is capped at `109` keys.
  2. **Adapt chunk size from response time (`t`), starting at `16`**: if `t < timeout / 4`, double the chunk size; if `t > timeout / 2`, halve it; on any timeout/`SlowDown`, reset to `16` and double the backoff pause.

---

### Case A3: Splitting Transposed Bloom Filters (`.bf`) by File Size Class (`openobserve/openobserve#15296` — Closed/Rejected)

- **The Context**: In [`openobserve#12121`](https://github.com/openobserve/openobserve/pull/12121) (`src/infra/src/bloom/mod.rs` and `src/search/src/bloom_pruner.rs`), OpenObserve introduced a brilliant **transposed (block-major) Split-Block Bloom Filter (`O2BF`)**:
  - An hour bucket with $M$ Parquet files builds a single `.bf` matrix where all $M$ files share uniform block count $B$ (`num_blocks`).
  - Because `block_index = fastmap(hash(value), B)` depends only on $B$, a query filtering `WHERE trace_id = 'abc'` maps `'abc'` to the **exact same block index `bi` across all $M$ files**.
  - Laying the file out row-major by block index (`Row bi = [f0.block_bi][f1.block_bi]...[f(M-1).block_bi]`, `M × 32` bytes) means pruning all $M$ files in that hour costs **1 footer read + 1 contiguous `M × 32`-byte S3 range `GET`**!
- **What [`openobserve#15296`](https://github.com/openobserve/openobserve/pull/15296) Tried**:
  A contributor noticed that when a high-cardinality partition key created 37 files in one hour ranging from `118` rows to `1.7M` rows, sizing every file's bloom column to the largest file's `num_blocks` produced a `350 MiB` `.bf` file next to `131 MiB` of Parquet (`9×` padding overhead). They proposed grouping files into power-of-two `num_blocks` size classes so each size class wrote its own smaller `.bf` (`350 MiB → 38 MiB`).
- **Why OpenObserve Rejected `#15296` ([`#15296#issuecomment-6167256094`](https://github.com/openobserve/openobserve/pull/15296#issuecomment-6167256094))**:
  > *"The transposed `.bf` layout is designed around one principle: a query should need as few object-store requests as possible. One `.bf` per hour means one footer fetch plus one range read per `(field, value)` for every file in that hour... The padding only costs storage bytes. It does not change what a query reads: the read is always one `M × 32` byte row per value, no matter how large `num_blocks` is... Splitting the hour into one `.bf` per size class turns that single request into up to a dozen per hour per value (your own example spans `num_blocks` from 8 to 65536, so 14 classes), and over a multi-day query that is a large latency regression for a storage saving."*

---

### Cases A4 & A5: 3-Hour Hash-Picked Single-Replica Merges (`#2916`), Idle `gc/hb` Suppression (`#2920`), and Non-Atomic Fenced-Mount Deletion (`#2919`)

As we analyzed in detail in **[Part 2](/blog/clickhouse-cas-part-write-relink-source-code-lifecycle/)** and **[Part 3](/blog/clickhouse-cas-merges-mutations-18-phase-gc-lifecycle/)**:
- **3-hour hash-picked single-replica merges (`#2916`, and upstream `ClickHouse#16240` $\rightarrow$ removed in `ClickHouse#34215`)**: Picking a merge executor by `CityHash64(part_name) % active_replicas` stalls every other replica for 3 hours whenever the hash-picked replica has `SYSTEM STOP MERGES` or missing source parts.
- **Suppressing `gc/hb` pulses between idle rounds (`#2920`)**: Because `P_leader = interval + T_leader > P_follower = interval + T_follower`, vernier drift places two follower ticks inside one leader sleep window every ~200 rounds, triggering false follower lease steals.
- **Auto-deleting expired `gc_fenced` mount slots (`#2919`)**: Deleting `owner`, `epoch`, and `mount` across 3 separate S3 deletes is non-atomic and resets `writer_epoch` to `1` if the server root ID ever returns—whereas caching terminal mount ETags in `MountTerminalCache` ([`Altinity/ClickHouse#2996`](https://github.com/Altinity/ClickHouse/pull/2996)) eliminates the per-round `GET`s with zero protocol risk.

---

## 3. Category B: What Was Tried and Succeeded (With Real Numbers)

Now compare the failed experiments above with the optimizations that **actually proved out in benchmarks and production**:

| # | Optimization | Where It Landed | Measured Before $\rightarrow$ After |
|---|---|---|---|
| **B1** | **Spill inline files $> 1\text{ MiB}$ to local temp + `shrink_to_fit()` + shared 16 MiB per-transaction writer budget + early staging release** | `Altinity/ClickHouse#2969` (**MERGED**) & `#2980` (**OPEN**, `@k-morozov`) | Pre-commit retained memory for 64 × 600 KiB `.idx` files dropped from **`64.26 MiB → 37.76 MiB (#2969) → 14.67 MiB (#2980)` (`-77%`)**, and finalize time improved from `36.38 ms → 31.39 ms`. |
| **B2** | **Size CAS blob upload buffers to `envelope + payload + 1 byte`** | Commit `269f1b317c4` (**MERGED**, `@filimonov`) | The `+ 1` byte prevents `WriteBufferFromS3` from hitting exact capacity and doubling its buffer right before upload; a 900 KiB blob's peak buffer dropped from **`2.77 MB → 0.93 MB (-66%)`**. |
| **B3** | **Bound GC ref-log read-ahead by listed keys + hourly orphan-manifest sweep (`3600s`)** | `Altinity/ClickHouse#2542` (`@pauloschade`), `#2800` & `#2954` (**MERGED**, `@filimonov`) | On an 800-table production cluster (1 writer, 2 readers), `CASGCReadAheadWasted` dropped from **`11.2M` to `0/round`**, cutting leader `404` `GET`s from **`2.4M/day` (58% of all leader `GET`s) to `2/round`**. |
| **B4** | **Per-request CAS windows, `CasOwner` cancellation & upload bandwidth pacing** | `Altinity/ClickHouse#2970` (**MERGED**) & `#2974` (**OPEN**, `@filimonov`) | `KILL QUERY`, `max_execution_time`, and `SYSTEM STOP MERGES/FETCHES` abort a 740 MB part upload on a 2 MB/s link in **`1.0–2.5s` instead of `265s`**, while honoring `max_remote_write_network_bandwidth`. |
| **B5** | **Load cold part-folder views under each query's own memory limit** | Commit `7ce535b2bc3` (**MERGED**, `@filimonov`) | Stopped re-issuing a cold manifest `GET` 53 times (~110s) on `MEMORY_LIMIT_EXCEEDED`, and allowed single-flight view followers to retry under their own budget when the leader query ran out of RAM. |
| **B6** | **`MountTerminalCache` + `RoundFoldSealCache` + `ServerUUID` trailing whitespace tolerance** | `Altinity/ClickHouse#2995` & `#2996` (**OPEN**, `@sks`) | Eliminates $1,440 \times M_{\text{term}}$ `GET`s/day on unchanged `gc_fenced` / clean-release mount slots, and cuts per-round `fold_seal` `GET`s from **`2 → 1` on `DEFER`** and **`5 → 1` on `FOLD`**. |
| **B7** | **`S3Queue` isolation on `MessageBrokerSchedulePool`, `idle_unregister_threshold_ms` & legacy `s3queue_` format setting normalization** | Commits `952bce098b3`, `e2654a27966`, `c92dc7ad13b` (`@sks`) | Moves long-running `ObjectStorageQueue` streaming loops off the shared `BackgroundSchedulePool` onto `MessageBrokerSchedulePool` (matching Kafka/RabbitMQ/NATS) so `S3Queue` and MergeTree chores never starve each other. |
| **B8** | **OpenObserve `O2PACK` multi-segment WAL packing, 80% ratio-based memory budget & dynamic daily/hourly partition compaction** | `openobserve/openobserve` `pack.rs`, `#14664`, `#16396`, `#17201` (**MERGED**) | Packs small stream segments into large `.pack` files before S3 upload; splits 80% of node RAM across 11 consumers by ratio (replacing 122% over-committed fixed-MB caches); merges quiet hourly streams into daily `DD/00` files after day seal. |

---

## 4. Category C: What Genuinely Remains Open in ClickHouse CAS (And What We Can Apply Today)

Now that we know what has already been tried, reverted, or merged, where are the **real, unblocked performance wins** remaining across `t=0 → t=9`?

### 1. Fix `PartFolderView::estimatedBytes()` 256-Byte Cache Undercount (`PartFolderAccess.cpp` — Flagged by `@filimonov` in `#2969`)

In his approval review of [`Altinity/ClickHouse#2969`](https://github.com/Altinity/ClickHouse/pull/2969#pullrequestreview-6114600123), `@filimonov` noted:
> *"The part-folder cache weight is a separate follow-up. It currently charges 256 bytes per view even when the view keeps a large decoded manifest alive. We could reuse the existing decoded-manifest weight there."*

Look at the two weight calculations in the C++ source (`src/Disks/DiskObjectStorage/MetadataStorages/ContentAddressed/`):

```cpp
// 1. In Pool/CasManifestReader.h:76 — ManifestDecodeCache charges the real retained inline + path bytes:
struct PartManifestWeight
{
    size_t operator()(const PartManifest & m) const
    {
        size_t bytes = 256;
        for (const auto & e : m.entries)
            bytes += e.path.size() + e.inline_bytes.size() + 96;
        return bytes;
    }
};

// 2. In Parts/PartFolderAccess.cpp:140 — CachedPartFolderAccess charges 256 + manifest_size:
size_t PartFolderView::estimatedBytes() const
{
    return 256 + manifest_size;
}
```
Why does `PartFolderView::estimatedBytes()` charge only `256` bytes? Because `CasRefLedger::resolveRef` resolves a part name from the in-memory ref table (which stores only `ManifestRef`, not the compressed object size), leaving **`resolved.manifest_size == 0`**!
- Even when a `PartFolderView` holds a `std::shared_ptr<const PartManifest> manifest_body` containing **15 MiB of decoded `inline_bytes`**, `PartFolderView::estimatedBytes()` returns **`256 + 0 = 256` bytes**!
- As a result, `cas_part_folder_cache` (`64 MiB` byte limit, `10,000` max entries) can retain thousands of multi-megabyte decoded manifests in RAM after they evict from `ManifestDecodeCache`, violating the exact node-memory budget discipline that OpenObserve enforced in [`openobserve#17201`](https://github.com/openobserve/openobserve/pull/17201)!
- **The Fix**: Share `PartManifestWeight` (`decodedPartManifestWeight(*manifest_body)`) in `PartFolderView::estimatedBytes()` so `CachedPartFolderAccess` charges the actual retained bytes of `manifest_body`.

---

### 2. Record Real `elapsed_microseconds` on S3 Conditional & Batch Deletes (`S3ObjectStorage.cpp:691, 783` — Flagged by `@filimonov` in `#2534`)

In [`Altinity/ClickHouse#2534#issuecomment-7359041306`](https://github.com/Altinity/ClickHouse/pull/2534#issuecomment-7359041306), `@filimonov` pointed out two existing call sites on `antalya-26.8` in `src/Disks/DiskObjectStorage/ObjectStorages/S3/S3ObjectStorage.cpp`:
- Line 691 (`S3ObjectStorage::removeObjectIfTokenMatchesImpl`)
- Line 783 (`S3ObjectStorage::removeObjectsIfExistImpl`)

Both pass a literal `/* elapsed_microseconds */ 0` to `blob_storage_log->addEvent(...)`:
```cpp
if (auto blob_storage_log = BlobStorageLogWriter::create(disk_name))
    blob_storage_log->addEvent(BlobStorageLogElement::EventType::Delete,
                               uri.bucket, object.remote_path,
                               object.local_path, object.bytes_size,
                               /* elapsed_microseconds */ 0, // <-- Hardcoded 0!
```
On `@filimonov`'s S3 benchmark stand, **151,567 out of 151,575 `Delete` rows in `system.blob_storage_log` recorded `0` microseconds**! Wrapping `used_client->DeleteObject(request)` and `used_client->DeleteObjects(request)` in a `Stopwatch` (and dividing batch elapsed microseconds by `objects.size()`, matching `deleteFileFromS3.cpp:165`) restores accurate delete latency telemetry for `system.blob_storage_log` and adaptive delete chunking.

---

### 3. Eliminate the 956k `GET`s/Day Orphan-Sweep Ref-Log Replay via a Generation-Scoped Owned-Manifest Set (`#2542` Design)

While `#2542` and `#2954` eliminated the **2.4M `404` `GET`s/day** caused by read-ahead overshooting epoch seals, `@pauloschade`'s production telemetry on 800 tables also revealed **~956,000 `200 OK` `GET`s/day** during orphan-manifest sweeps.
- **Root Cause (`#2542#issuecomment-6126473570`)**: On every sweep page, `CasOrphanManifestSweep` rebuilds each namespace's protection view by replaying its ref-log from `_snap` (or from genesis for the 90% of tables small enough to have no `_snap`), even though the GC fold *already* folded all transactions below its durable cursor!
- **`@filimonov`'s Root-Cause Solution**: Have the GC fold persist a **durable owned-manifest set per namespace** under `gc/gen/<gen>/...` (derived directly from `manifestEdgesOfTxn` during the fold), so the orphan-manifest sweep checks candidate manifest keys against that set and only reads the uncommitted tail above the fold cursor!

---

### 4. Practical Configuration & Architecture Speedups You Can Apply Today (Inspired by OpenObserve & Antalya Stand Benchmarks)

Even before new C++ patches merge, combining the lessons from OpenObserve (`pack.rs`, `bloom/mod.rs`, `classifier.rs`, `file_cache.rs`, `memory_breaker.rs`) with Antalya CAS's existing knobs yields four immediate production speedups:

```mermaid
flowchart LR
    subgraph L1["1. Coalesce S3Queue Commits (O2Pack Lesson)"]
        S1["Set max_processed_files_before_commit = 50<br/>& max_processed_bytes_before_commit = 512 MiB<br/>-> Amortizes 4-step PartWriteTxn & Keeper commit<br/>across 50 NDJSON files (50× fewer manifest PUTs!)"]
    end

    subgraph L2["2. Inline Bloom Skip Indexes (O2BF #15296 Lesson)"]
        S2["Cap merged parts at 1–2 GiB & use<br/>TYPE bloom_filter(0.025) GRANULARITY 4<br/>-> skp_idx_*.idx stays <= 1 MiB -> INLINED in .zst manifest!<br/>-> Reader prunes 100+ parts in RAM with 0 S3 GETs!"]
    end

    subgraph L3["3. Hot NVMe -> Cold CAS (O2 Immutable->Dump Lesson)"]
        S3["Use tiered_cas (local *gd NVMe hot + S3 CAS cold)<br/>with perform_ttl_move_on_insert = false<br/>-> Hot inserts commit in <5 ms on NVMe;<br/>only compacted ~1 GiB parts pay S3 PartWriteTxn RTTs!"]
    end

    subgraph L4["4. 80% Ratio Memory Budget (O2 #17201 Lesson)"]
        S4["Budget ManifestDecodeCache (128 MiB),<br/>PartFolderCache (64 MiB), MarkCache (5 GiB),<br/>and S3Queue threads × max_insert_block_size<br/>so worst-case sum stays <= 80% of node RAM!"]
    end

    L1 --> L2 --> L3 --> L4
```

1. **Coalesce Multi-File `S3Queue` Commits (The `O2PACK` Lesson for `t=0..t=5`)**:
   - Just as OpenObserve's `PackWriter` (`src/ingester/src/pack.rs`) packs multiple small stream segments into one large `.pack` file before touching storage, configure `S3Queue` with `max_processed_files_before_commit = 50`, `max_processed_bytes_before_commit = 536870912` (`512 MiB`), and `max_processing_time_sec_before_commit = 5`.
   - Instead of paying 4 sequential S3 round-trips in `Cas::PartWriteTxn` (`~60–140 ms`) and 2 Keeper commits for every 5 MB NDJSON file, `writer-0` parses up to 50 files into a single large `MergeTree` part before executing **one** `PartWriteTxn` commit.
2. **Keep Secondary Bloom Skip Indexes Inside the `1 MiB` CAS Inline Budget (The `O2BF` `#15296` Lesson for `t=4` & `t=8`)**:
   - OpenObserve rejected `#15296` to preserve **1 S3 request per hour** when pruning files by `trace_id`.
   - In ClickHouse CAS, you can get **0 S3 requests** for skip-index pruning by keeping each part's `skp_idx_<name>.idx` file $\le 1\text{ MiB}$ (`cas_inline_max_file_size_bytes`) and total inline files $\le 16\text{ MiB}$ (`cas_inline_max_part_bytes`, now safely spilled if exceeded thanks to `#2969`).
   - By capping `max_bytes_to_merge_at_max_space_in_pool = 1073741824` (`1 GiB`) and defining `INDEX idx_trace trace_id TYPE bloom_filter(0.025) GRANULARITY 4`, the bloom filter index file is `~200–600 KiB`—so CAS **packs the entire bloom filter inline inside the `.zst` Part Manifest**!
   - When `reader-0` relinks the part via `CA_RELINK_COOKIE`, the bloom filter is already in `ManifestDecodeCache` in RAM: a `WHERE trace_id = '...'` query prunes 100 parts in memory with **zero S3 `GET`s** and issues a ranged blob `GET` (at offset `256 + mark_offset`) only for the 1 part that matches!
3. **Separate Hot NVMe Ingest From Cold CAS Publication (The `Immutable → dump.rs` Lesson for `t=5`)**:
   - On high-throughput ingest (`30–100 TB/day`), use a `tiered_cas` storage policy (`perform_ttl_move_on_insert = false`) pairing a local `*gd` NVMe `hot` volume with the S3 CAS `cold` volume. Fresh inserts commit to local NVMe in `< 5 ms`, compact at `3 GB/s` into `~1 GiB` wide parts, and age onto `1×` S3 CAS asynchronously.
4. **Enforce an Explicit 80% Node Memory Budget Across All Caches & Ingest Buffers (The `openobserve#17201` Lesson)**:
   - Sum `s3queue_processing_threads_num × max_insert_block_size × avg_row_width` + `background_pool_size × merge_ram` + `cas_manifest_decode_cache_bytes` + `cas_part_folder_cache_bytes` + `mark_cache_size` + `uncompressed_cache_size` so their worst-case total never exceeds `80%` of container/VM RAM.

---

## Complete 4-Part "Lifecycle of Data in ClickHouse CAS" Series Index

1. **[Part 1 — Interactive `t=0 → t=9` D3 Primer: From `S3Queue` NDJSON & Materialized Views to Data Parts, Engine Types, Multi-Writer/Multi-Reader Relink, and Latency Bottlenecks](/blog/clickhouse-s3queue-ndjson-to-antalya-cas-deep-dive/)**
2. **[Part 2 — Inside `Cas::PartWriteTxn`, `PayloadHybrid` Manifests, `CA_RELINK_COOKIE`, `ServerUUID` Mount Leases, and Why Single-Replica Merge Waiting Stalls Queues](/blog/clickhouse-cas-part-write-relink-source-code-lifecycle/)**
3. **[Part 3 — Zero-Byte Mutations, the 18-Phase Garbage Collector (`CasGc`), Multi-Node Lease Drift, and S3 Request Math](/blog/clickhouse-cas-merges-mutations-18-phase-gc-lifecycle/)**
4. **Part 4 (This Post) — What Actually Speeds Up `S3Queue` & CAS, What Regressed in Benchmarks, and Lessons from OpenObserve**
