---
layout: post
title: "Lifecycle of Data in ClickHouse CAS (Part 3): Zero-Byte Mutations, the 18-Phase Garbage Collector (CasGc), Multi-Node Lease Drift, and S3 Request Math"
date: 2026-12-02 14:00:00 -0800
series: "ClickHouse on AWS: Self-Managed from First Principles"
series_order: 51
mermaid: true
description: "Part 3 of the Lifecycle of Data in ClickHouse CAS: how mutations, ALTER repoints, DETACH/ATTACH, and part drops work as manifest and ref-log transitions, how the 18-phase CAS Garbage Collector (CasGc) folds refs -> manifests -> blobs, why suppressing gc/hb between idle rounds triggers multi-node follower lease steals, and the exact S3 request and dollar math behind MountTerminalCache and RoundFoldSealCache."
image: /assets/images/diagrams/clickhouse/s3queue-ndjson-to-cas-reader-flow.svg
tags: [clickhouse, cas, antalya, cpp, garbage-collection, s3, finops, architecture, mergetree]
permalink: /blog/clickhouse-cas-merges-mutations-18-phase-gc-lifecycle/
faqs:
  - question: "How does ClickHouse CAS execute a mutation or ALTER column rewrite without copying unchanged columns?"
    answer: "On a CAS disk, a part manifest is immutable, so a mutation or ALTER writes a new manifest (a repoint) over the existing blob set and moves the part's ref to the new manifest in a single ref-log record. Unchanged columns are carried forward via createHardLink as a tokenless evidence dependency with zero HEAD and zero GET requests; only the modified column's new .bin blob is uploaded."
  - question: "How does ClickHouse CAS remove an outdated part after a merge finishes?"
    answer: "Removing an outdated part from a CAS disk costs exactly one ref-log record (-1 edge) that drops the part's ref. Unlike traditional disks, MergeTree does not rename the part to delete_tmp_<name> or unlink its 40+ files one by one. Physical deletion of the unreferenced manifest and blobs happens asynchronously during a subsequent 18-phase CAS GC round once all replicas have dropped their refs."
  - question: "Why can't CasGcScheduler suppress gc/hb heartbeat pulses while the GC leader is sleeping between idle rounds?"
    answer: "In CasGc::acquireOrRenewLease, a follower steals the GC lease when both (lease.owner, lease.seq) in gc/state and (hb.owner, hb.hb_seq) in gc/hb remain unchanged across two consecutive follower ticks. Because CasGcScheduler::loop() sleeps for interval after each round finishes, the leader's cycle period (interval + T_leader) is slightly longer than a follower's cycle period (interval + T_follower). By vernier drift, two consecutive follower ticks periodically land inside a single leader sleep window where round_in_flight is false. Without gc/hb pulses during that sleep window, the follower steals the lease from a healthy idle leader."
  - question: "How much does idle CAS GC cost per month on S3, and what do MountTerminalCache and RoundFoldSealCache save?"
    answer: "On a settled 3-node cluster after Altinity/ClickHouse#2800 (with cas_gc_interval_sec = 60, gc_fold_max_defer_rounds = 8, and cas_orphan_manifest_sweep_interval_sec = 3600), baseline idle GC issues 13,464 PUT/LISTs and 29,280 GETs per day—costing only ~$2.37/month per pool on AWS S3. MountTerminalCache (Altinity/ClickHouse#2996) eliminates M_term per-round GETs on retired/fenced mount slots (saving 28,800 to 144,000 GETs/day as ephemeral pods churn), and RoundFoldSealCache cuts per-round fold_seal GETs from 2 -> 1 on DEFER rounds and 5 -> 1 on FOLD rounds."
---

In **[Part 1](/blog/clickhouse-s3queue-ndjson-to-antalya-cas-deep-dive/)**, we traced an `S3Queue` NDJSON batch from raw JSON lines to a Reader `SELECT` query using our **interactive `t=0 → t=9` D3 animation**, and in **[Part 2](/blog/clickhouse-cas-part-write-relink-source-code-lifecycle/)**, we examined `Cas::PartWriteTxn`'s 11 crash windows, the 7 gates of `CA_RELINK_COOKIE`, `ServerUUID` mount leases ([`Altinity/ClickHouse#2995`](https://github.com/Altinity/ClickHouse/pull/2995)), and why every replica runs merges independently ([`Altinity/ClickHouse#2916`](https://github.com/Altinity/ClickHouse/pull/2916)).

Now, in **Part 3**, we follow the data part through the **second half of its life**:
1. What happens when you run a **Mutation (`ALTER TABLE ... UPDATE/DELETE`)**, an **`ALTER` metadata rewrite**, a **`DETACH` / `ATTACH`**, or an **Outdated Part Drop** after a background merge?
2. How does the **18-Phase CAS Garbage Collector (`Cas::Gc::runRegularRound()` in `CasGc.cpp`)** know when an `XXH3-128` blob in S3 is safe to delete across 15 independent Writer and Reader replicas without using ClickHouse Keeper?
3. What happens inside `CasGcScheduler` when multiple replicas contend for GC leadership, why did suppressing `gc/hb` between idle rounds in [`Altinity/ClickHouse#2920`](https://github.com/Altinity/ClickHouse/pull/2920) trigger periodic follower lease steals, and what are the exact S3 request and dollar numbers behind [`Altinity/ClickHouse#2996`](https://github.com/Altinity/ClickHouse/pull/2996)?

{% include chinit-callout.html %}

**Key takeaways**

- **Mutations, `ALTER`s, `DETACH`es, and part drops never copy or unlink blobs.** A mutation or `ALTER` writes a new `.zst` manifest adopting unchanged columns by tokenless evidence (`0` `HEAD`s, `0` `GET`s) and repoints the ref; dropping an outdated part after a merge is a single `-1` ref-log record.
- **`CasGc` is an 18-phase in-degree reducer over `refs → manifests → blobs`.** No blob is ever deleted in one round: a blob reaching in-degree `0` becomes a `Candidate`, gets a `blob-intents/<algo>/<hex>/<dialect>/<etag>` warning object on a subsequent round, and is deleted only on a later round via exact-incarnation conditional delete.
- **Multi-node GC lease liveness relies on `gc/hb` pulsing during the sleep gap between rounds.** Because `P_leader = interval + T_leader > P_follower = interval + T_follower`, two follower ticks periodically fall inside one leader sleep window (`!round_in_flight`); keeping `heartbeatLoop()` active prevents false lease handovers.
- **Settled idle GC costs only `~$2.37/month` per pool on S3—and `MountTerminalCache` + `RoundFoldSealCache` (`Altinity/ClickHouse#2996`) cut the remaining redundant `GET`s.** Caching `gc_fenced` / clean-release mount ETags prevents $O(M_{\text{historical\_mounts}})$ `GET` growth, while caching the adopted `fold_seal` per round drops `fold_seal` `GET`s from `2 → 1` on `DEFER` and `5 → 1` on `FOLD`.
{: .key-takeaways}

---

## 1. Post-Insert Part Operations: Mutations, Repoints, `DETACH`/`ATTACH`, and Part Removal

On a classical filesystem or plain S3 disk, mutating 1 column of a 50-column `MergeTree` part, detaching a partition, or dropping 10 merged source parts requires dozens of S3 `CopyObject` or `DeleteObject` calls.

Because Antalya CAS separates **Refs** (mutable pointers in `cas/ns/stream/<life_id>/_log/`), **Manifests** (immutable file lists in `cas/manifests/`), and **Blobs** (immutable content-hashed bodies in `blobs/<algo>/`), every post-insert `MergeTree` operation reduces to a tiny metadata transition:

```mermaid
flowchart LR
    subgraph Before["Committed Part 202612_1_2_1 (Gen 1)"]
        Ref1["Ref: 202612_1_2_1"] --> Man1["Manifest M1 (.zst)<br/>• ts.bin -> Blob A<br/>• tenant_id.bin -> Blob B<br/>• payload.bin -> Blob C<br/>• inline: count.txt, primary.idx"]
    end

    subgraph Ops["How Each MergeTree Operation Maps onto CAS"]
        OpMut["1. Mutation (ALTER UPDATE payload)<br/>createHardLink on ts.bin & tenant_id.bin:<br/>• Adopts Blob A & Blob B by evidence (0 HEAD, 0 GET!)<br/>• Uploads ONLY new payload.bin -> Blob D<br/>• Writes Manifest M2 & repoints Ref -> M2"]
        OpDet["2. DETACH / Rename (tmp_ -> final)<br/>moveRefExact in ref-log:<br/>• Renames ref 202612_1_2_1 -> detached/202612_1_2_1<br/>• 1 ref-log record, 0 manifest or blob I/O!"]
        OpDrop["3. Outdated Part Drop (After Merge)<br/>dropRef in ref-log:<br/>• Appends ONE atomic -1 ref-log record<br/>• No delete_tmp_ rename, no per-file unlinks!"]
    end

    Before --> OpMut
    Before --> OpDet
    Before --> OpDrop
```

| `MergeTree` Operation | What Classical Disks Do | What Altinity CAS (`metadata_type = cas`) Does | S3 Data Bytes Moved |
|---|---|---|---|
| **Mutation (`ALTER TABLE ... UPDATE col = ...`)** | Hardlinks local files or issues S3 `CopyObject` for every unchanged column file. | Calls `createHardLink` per unchanged file $\rightarrow$ records a **tokenless evidence dependency** (`TrustedManifest`) with **0 `HEAD` and 0 `GET` requests**. Uploads only the mutated column's `.bin` blob, writes a new `.zst` manifest, and repoints the ref. | **0 bytes** for all unchanged columns |
| **Metadata Rewrite (`ALTER MODIFY COLUMN` comment/codec)** | Rewrites metadata files and copies/renames part directory. | **The Repoint**: writes a new `.zst` manifest with updated inline metadata bytes pointing to the exact same `BlobRef`s and appends 1 ref-log repoint record. | **0 bytes** |
| **Part Rename (`tmp_insert_... → 202612_1_1_0`) or `DETACH`** | Renames directory or copies + deletes every object under the prefix. | Inside one transaction: pure in-memory overlay re-key. Across committed refs in the same table namespace: 1 ref-log `Move` record (`moveRefExact`). | **0 bytes** |
| **Outdated Part Removal (after background merge)** | Renames directory to `delete_tmp_<part>` and unlinks 20–50 files one by one. | Appends **1 atomic `-1` ref-log record** dropping the part's ref. `CasGc` asynchronously reclaims the manifest and blobs once no replica references them. | **0 bytes** (1 ref-log write) |

---

## 2. Inside the 18-Phase CAS Garbage Collector (`Cas::Gc::runRegularRound()`)

Because `writer-0..N` and `reader-0..M` all point to the same content-addressed `blobs/<algo>/<hex[0:2]>/<hex>` objects—and dropping a part after a merge only appends a `-1` record to that replica's own ref-log—**who actually deletes dead manifests and dead blobs from S3?**

Every `cas_gc_interval_sec` (default `60` seconds, or `300` seconds on large production pools), each mounted server's `CasGcScheduler` wakes up and contends for the pool's single **GC Leader Lease (`gc/state`)**. Only **1 replica** leads the pool's GC round; the other $R - 1$ replicas act as followers, verify the leader is alive (`3 GET`s), and immediately return `NotALeader`.

### Full CAS GC Scheduler, Lease & 18-Phase Round Blueprint

```text
+=======================================================================================================+
|                        1. PER-REPLICA CAS GC SCHEDULER (CasGcScheduler.cpp)                           |
|                                                                                                       |
|  Thread 1: CasGcScheduler::loop() (wakes every cas_gc_interval_sec = 60s)                             |
|    |-- store->cancelIdleOwnCreatingRows()  [1 GET cas/ref_catalog]                                    |
|    |-- gc.runRegularRound(onLeaseAcquired, allow_steal=true)                                          |
|                                                                                                       |
|  Thread 2: CasGcScheduler::heartbeatLoop() (wakes every hb_interval = interval / 4 = 15s)             |
|    |-- if (i_am_leader): Cas::Gc::pulseHeartbeat()  [1 GET + 1 PUT gc/hb -> bumps hb_seq]             |
|        (CRITICAL: Must keep pulsing while sleeping between rounds so followers see hb_seq moving!)    |
+=======================================================================================================+
                                                   |
                                                   v
+=======================================================================================================+
|                      2. PHASE 1: LEASE ACQUISITION / RENEWAL (acquireOrRenewLease)                    |
|                                                                                                       |
|  op.readModifyWrite("gc/state"):                                                                      |
|    - If current.lease.owner == my_gc_id (Leader Renewal):                                             |
|        ++next.lease.seq; PUT("gc/state")  ---> Returns acquired_lease = true                          |
|    - If current.lease.owner != my_gc_id (Follower Check):                                             |
|        GET("gc/hb") -> decode (hb.owner, hb.hb_seq)                                                   |
|        incumbent_renewed = (lease.owner != last_owner) || (lease.seq != last_seq)                     |
|        hb_alive          = (hb.owner    != last_hb_owner) || (hb.hb_seq > last_hb_seq)                |
|        If (!incumbent_renewed && !hb_alive && allow_steal):                                           |
|            STEAL LEASE! (owner = my_gc_id, ++seq, PUT "gc/state")                                     |
|        Else:                                                                                          |
|            Remember (lease.owner, lease.seq, hb.owner, hb.hb_seq); return NotALeader (3 GETs total)   |
+=======================================================================================================+
                                                   | (Leader only)
                                                   v
+=======================================================================================================+
|                     3. PHASES 2..4: PRE-FOLD GATES (Run on EVERY Leader Round)                        |
|                                                                                                       |
|  Phase 2: pre_fold_ref_drain (drainCompletedRemoving)                                                 |
|    |-- 1 GET cas/ref_catalog (helps finish any committed `Removing` / stale `Creating` rows)          |
|                                                                                                       |
|  Phase 3: heartbeat_floor (computeHeartbeatFloor in CasServerRoot.cpp)                                |
|    |-- 1 LIST gc/server-roots/                                                                        |
|    |-- For each gc/server-roots/<srid>/mount:                                                         |
|        |-- [Altinity/ClickHouse#2996: MountTerminalCache]                                             |
|        |   If <srid> is cached as `gc_fenced` or `clean_release` AND listed.etag == cached.etag:      |
|        |     -> SKIP GET! Count as already_fenced / terminated immediately (0 S3 GETs!)               |
|        |-- Otherwise: 1 GET (and conditional fence PUT if token held unchanged >= threshold_ms)       |
|                                                                                                       |
|  Phase 4: defer_decision                                                                              |
|    |-- [Altinity/ClickHouse#2996: RoundFoldSealCache in Gc::readFoldSeal()]                           |
|    |-- rowDecisionDue(state, new_round):                                                              |
|    |     Calls readFoldSeal(snap_gen, snap_attempt) -> 1 GET fold_seal (CACHED for rest of round!)    |
|    |-- listRefPrefix(state, state_etag):                                                              |
|    |     1. enumerateRefPrefix()       -> 1 LIST cas/ns/stream/                                       |
|    |     2. CasRefCatalog::read()      -> 1 GET  cas/ref_catalog                                      |
|    |     3. readFoldSeal(gen, attempt) -> 0 GETs (CACHE HIT from rowDecisionDue!)                     |
|    |-- shouldDeferRound(changed_shards, row_decision_due, rounds_since_last_fold, threshold, max=8)   |
+=======================================================================================================+
                         |                                                 |
          [defer_round == true (Rounds 1..8)]               [defer_round == false (9th Round or Active)]
                         |                                                 |
                         v                                                 v
+--------------------------------------------------+   +------------------------------------------------+
| 4A. DEFERRED ROUND (No Snapshot Rebuild)         |   | 4B. FOLDING ROUND (Phases 5..18)               |
|                                                  |   |                                                |
| ++rounds_since_last_fold_                        |   | rounds_since_last_fold_ = 0                    |
|                                                  |   |                                                |
| Phase 16: namespace_cleanup                      |   | • Phase 5 (parent_seal_read):                  |
|   runNamespaceJanitor(suppress_destructive=TRUE) |   |     readFoldSeal() -> 0 GETs (CACHE HIT!)      |
|   |-- 1 LIST cas/ns/stream/ (1 page)             |   | • Phase 6..7 (fold_ref_group & fold_seal_read):|
|   |-- 1 GET  cas/ref_catalog                     |   |     readFoldSeal() x2 -> 0 GETs (CACHE HIT!)   |
|   |-- [!] NO DELETES & NO CURSOR ADVANCE!        |   | • Phase 8..10 (fold_ref_intake, intent_sweep,  |
|                                                  |   |     fold_reduce across 16 shards)              |
| Returns RoundReport{deferred = true}             |   | • Phase 11..12 (fold_seal_write &              |
| (No fold_seal write, no gc/state commit)         |   |     pending_deletes: create intents / delete)  |
+--------------------------------------------------+   | • Phase 13 (round_commit: 1 PUT gc/state +     |
                                                       |     pruneSupersededGenerations)                |
                                                       | • Phase 14..15 (handoff_reclaim,               |
                                                       |     manifest_deletes, orphan_sweep 1/hr #2800) |
                                                       | • Phase 16: namespace_cleanup                  |
                                                       |     (suppress_destructive=FALSE -> DELETES!)   |
                                                       | • Phase 17: ref_object_cleanup                 |
                                                       |     (cleanupRefObjects -> trims folded logs!)  |
                                                       +------------------------------------------------+
```

### How a Blob Is Reclaimed Across Three Rounds (The Two-Step Intent Protocol)

Why can `CasGc` never accidentally delete a blob that a concurrent Writer is about to reuse? Because `CasGc` **never** deletes a blob in the same round its reference count drops to `0`:

1. **Fold Round $R$ (In-Degree Drops to `0` $\rightarrow$ `Candidate`)**:
   - All replicas have dropped their refs to old merged part `202612_1_1_0`.
   - In Phase 10 (`fold_reduce`), the shard reducer merges the `-1` deltas and sees that blob `a1b2...`'s net in-degree has reached `0`.
   - Instead of deleting `blobs/xxh3/a1/a1b2...`, Round $R$ records `a1b2...` as a **`Candidate`** (`condemn_round = R`) in the shard's `blob_target` run and summarizes `oldest_nonpending_condemn_round = R` in the new `fold_seal`.
2. **Fold Round $R + 1$ (`rowDecisionDue` Forces Fold $\rightarrow$ Publish Deletion Intent $\rightarrow$ `Pending`)**:
   - On the very next round ($R + 1$), `rowDecisionDue()` reads `fold_seal.condemned_summary`, sees `oldest_nonpending_condemn_round < R + 1`, and **refuses to defer** (`row_decision_due = true`).
   - Phase 12 (`pending_deletes`) sends a `HEAD` on `blobs/xxh3/a1/a1b2...` to observe its exact ETag token `T1`, and writes a **Deletion Intent** object:
     `s3://cas-pool/blob-intents/xxh3/a1/a1b2.../etag/T1`
   - As we saw in [Part 2](/blog/clickhouse-cas-part-write-relink-source-code-lifecycle/), any concurrent Writer running `PartWriteTxn::putBlob` checks `GET blob-intents/.../etag/T1` after `HEAD`. Once this intent object exists, no Writer will adopt incarnation `T1`—a Writer with the same bytes will re-upload a fresh incarnation `T2`!
   - Round $R + 1$ commits `a1b2...` (token `T1`) as **`Pending`** (`pending_total > 0`).
3. **Fold Round $R + 2$ (`Pending` $\rightarrow$ Exact-Token Delete)**:
   - Because `pending_total > 0`, `rowDecisionDue()` forces Round $R + 2$ to fold immediately.
   - If no new `+1` ref edge rescued `a1b2...` during Round $R + 1$, Phase 12 deletes `blobs/xxh3/a1/a1b2...` (verifying token `T1` via `HEAD` before deleting!) and then cleans up the `blob-intents/` warning object.

---

## 3. Multi-Node Lease Drift & What We Learned in `Altinity/ClickHouse#2920` and `#2996`

In [`Altinity/ClickHouse#2920`](https://github.com/Altinity/ClickHouse/pull/2920), we investigated four ways to reduce background S3 requests on an idle CAS pool. `@filimonov`'s [review comment](https://github.com/Altinity/ClickHouse/pull/2920#issuecomment-7326924200) identified two mechanisms that are clean and effective (now shipped in **[`Altinity/ClickHouse#2996`](https://github.com/Altinity/ClickHouse/pull/2996)**) and two subtle distributed-systems traps to avoid.

### Trap 1: Why Suppressing `gc/hb` Between Idle Rounds Causes Multi-Node Lease Steals

In `CasGcScheduler.cpp`, two background threads run on the GC Leader:
- `CasGcScheduler::loop()`: wakes every `interval` (`60s`), renews `gc/state` (`++lease.seq`), runs the round, and then calls `wake.wait_for(lock, interval)` to sleep for `60s` *after* the round returns.
- `CasGcScheduler::heartbeatLoop()`: wakes every `hb_interval = interval / 4 = 15s` and pulses `gc/hb` (`++hb_seq`).

In PR `#2920`, we initially thought: *"When the leader is sleeping between healthy idle rounds (`!round_in_flight`), why pulse `gc/hb` every 15 seconds? Doesn't `acquireOrRenewLease()` bump `gc/state.lease.seq` every 60 seconds anyway?"*

Here is why that breaks on any cluster with $\ge 2$ nodes:
- Because `wait_for(interval)` sleeps for a full `interval` (`60.0s`) **after** each round completes:
  - **Leader cycle period**: $P_{\text{leader}} = 60.0\text{ s} + T_{\text{leader}}$ (where $T_{\text{leader}} \approx 0.4\text{–}0.8\text{ s}$ for 15 S3 requests).
  - **Follower cycle period**: $P_{\text{follower}} = 60.0\text{ s} + T_{\text{follower}}$ (where $T_{\text{follower}} \approx 0.1\text{ s}$ for 3 `GET`s).
- Because $P_{\text{follower}} < P_{\text{leader}}$, the follower's tick drifts $\approx 0.3\text{–}0.7\text{ s}$ earlier relative to the leader's tick on every round!
- Every $\approx \frac{60\text{ s}}{0.3\text{ s}} \approx 200$ rounds (~3.3 hours), **two consecutive follower ticks (`Tick k` and `Tick k+1`) land strictly inside the leader's 60.0-second sleep window between `Leader Round m` and `Leader Round m+1`**:

```mermaid
sequenceDiagram
    autonumber
    participant L as Leader Node (writer-0)<br/>Period = 60.0s + 0.8s = 60.8s
    participant S3 as Shared S3 Pool<br/>(gc/state & gc/hb)
    participant F as Follower Node (writer-1)<br/>Period = 60.0s + 0.1s = 60.1s

    L->>S3: Leader Round 10 (t = 60.0s..60.8s): PUT gc/state {owner: w0, seq: 10}
    Note over L: Leader Round 10 finishes at t = 60.8s (round_in_flight = false)<br/>Leader now sleeps for 60.0s until t = 120.8s!

    F->>S3: Follower Tick 1 (t = 60.85s): GET gc/state (seq=10), GET gc/hb (hb_seq=40)
    Note over F: Follower remembers (seq=10, hb_seq=40) and sleeps 60.0s until t = 120.85s

    rect rgba(239, 68, 68, 0.15)
    Note over L,S3: t = 75s, 90s, 105s, 120s: heartbeatLoop() wakes every 15s on Leader
    Note over L: ❌ If heartbeatLoop() is suppressed when !round_in_flight:<br/>gc/hb remains frozen at hb_seq = 40!
    end

    F->>S3: Follower Tick 2 (t = 120.85s — BEFORE Leader Round 11 commits!):<br/>GET gc/state -> STILL seq=10! GET gc/hb -> STILL hb_seq=40!
    F->>S3: 🚨 Both (owner, seq) and (hb_owner, hb_seq) unchanged across 2 follower ticks!<br/>Follower STEALS LEASE: PUT gc/state {owner: w1, seq: 11}
```

Every such false lease steal deposes a healthy idle leader, wipes all leader-local in-memory caches (`mount_obs`, `mount_terminal_cache`, `rounds_since_last_fold_`), and forces an unnecessary handover round! Keeping `heartbeatLoop()` pulsing every 15 seconds during the sleep gap guarantees `hb_seq` advances 3–4 times between `Follower Tick 1` and `Follower Tick 2`, preventing false steals completely.

### Trap 2: Why the Periodic 9th-Round Fold (`gc_fold_max_defer_rounds = 8`) Cannot Be Short-Circuited Forever

On an idle pool (`changed_shards == 0` and `!rowDecisionDue`), `shouldDeferRound()` defers up to `gc_fold_max_defer_rounds = 8` consecutive rounds and then forces **1 `FOLD` round on every 9th round**.

Why is that periodic 9th-round `FOLD` mandatory even when no new parts were inserted?
- On a `DEFER` round, Phase 16 (`runNamespaceJanitor`) runs with **`suppress_destructive = true`**—it lists one page of `cas/ns/stream/` for observability, but **deletes nothing and does not advance the janitor cursor**!
- Three budgeted background cleanup tasks **only make destructive progress during a `FOLD` round**:
  1. **Phase 13 (`pruneSupersededGenerations`)**: deletes old `gc/gen/<g>/` snapshot generations beyond `cas_gc_snapshot_generations_to_keep`, capped per round by `gc_round_prefix_wholesale_budget`.
  2. **Phase 16 (`runNamespaceJanitor` with `suppress_destructive = false`)**: deletes dead-life namespace debris and advances the janitor cursor across multi-page streams.
  3. **Phase 17 (`cleanupRefObjects` / `ref_object_cleanup`)**: trims folded ref-log objects (`_log/*.zst`) that have already been compacted into a `_snap/*.zst`, capped per round by `gc_round_ref_cleanup_budget`.
- If a busy ingest burst creates multiple rounds' worth of generation-pruning or ref-log trimming work and the cluster then goes completely idle, the periodic 9th-round `FOLD` is the retry backstop that drains that remaining backlog to zero!

---

## 4. Exact S3 Request & Dollar Cost Math on `antalya-26.8` (and What `Altinity/ClickHouse#2996` Saves)

To see how cheap settled CAS GC already is after [`Altinity/ClickHouse#2800`](https://github.com/Altinity/ClickHouse/pull/2800) (which moved the orphan-manifest sweep to a 1-hour schedule, `cas_orphan_manifest_sweep_interval_sec = 3600`), here is the exact request and AWS S3 cost breakdown for a 3-node cluster (`1` GC leader + `2` GC followers, `cas_gc_interval_sec = 60` $\rightarrow$ `1,280 DEFER` + `160 FOLD` rounds/day):

| Phase / Component | Per Leader `DEFER` Round (1,280 / day) | Per Leader Idle `FOLD` Round (160 / day) | Per Follower Tick (2 followers $\times$ 1,440 / day) |
|---|---|---|---|
| `cancelIdleOwnCreatingRows` | `1 GET` (`cas/ref_catalog`) | `1 GET` (`cas/ref_catalog`) | `1 GET` (`cas/ref_catalog`) |
| `lease` (`acquireOrRenewLease`) | `1 GET + 1 PUT` (`gc/state`) | `1 GET + 1 PUT` (`gc/state`) | `2 GET` (`gc/state`, `gc/hb`) |
| `onLeaseAcquired` + 4 `heartbeatLoop` pulses | `5 GET + 5 PUT` (`gc/hb`) | `5 GET + 5 PUT` (`gc/hb`) | — |
| `pre_fold_ref_drain` | `1 GET` (`cas/ref_catalog`) | `1 GET` (`cas/ref_catalog`) | — |
| `heartbeat_floor` (`computeHeartbeatFloor`) | `1 LIST + (3 + M_term) GET` | `1 LIST + (3 + M_term) GET` | — |
| `defer_decision` (`rowDecisionDue` + `listRefPrefix`) | `1 LIST + 1 GET (catalog) + 2 GET (fold_seal)` | `1 LIST + 1 GET (catalog) + 2 GET (fold_seal)` | — |
| `parent_seal_read` + `fold_seal_read` ($\times 2$) | — | `3 GET (fold_seal)` | — |
| `fold` (`intent_sweep`, `fold_seal_write`, `round_commit`) | — | `1 LIST + 2 PUT` (+`1 LIST`/hr orphan sweep) | — |
| `namespace_cleanup` (1 page) | `1 LIST + 1 GET` (`cas/ref_catalog`) | `1 LIST + 1 GET` (`cas/ref_catalog`) | — |
| **Baseline Total (`antalya-26.8`)** | **`6 PUT + 3 LIST + (14 + M_term) GET`** | **`8 PUT + 4 LIST + (17 + M_term) GET`** | **`3 GET`** |
| **With [`Altinity/ClickHouse#2996`](https://github.com/Altinity/ClickHouse/pull/2996)** | **`6 PUT + 3 LIST + 13 GET` (`0 M_term GETs!`)** | **`8 PUT + 4 LIST + 13 GET` (`0 M_term GETs!`)** | **`3 GET`** |

### Monthly AWS S3 Cost & Savings Summary (`$5.00/1M` PUT/LIST, `$0.40/1M` GET)

1. **Baseline Settled Pool ($M_{\text{term}} = 0$ historical terminal mount slots)**:
   - **Tier-1 (`PUT` + `LIST`)**: `13,464 / day` (`403,920 / month`) = **`$2.02 / month`**
   - **Tier-2 (`GET`)**: `29,280 / day` (`878,400 / month`) = **`$0.35 / month`**
   - **Total Baseline Idle GC Cost**: **`~$2.37 / month per pool`**!
2. **What `MountTerminalCache` ([`Altinity/ClickHouse#2996`](https://github.com/Altinity/ClickHouse/pull/2996)) Saves**:
   - Whenever an ephemeral Kubernetes pod, decommissioned server root, or fenced writer epoch leaves behind a terminal (`gc_fenced` or clean-release) `/mount` slot under `gc/server-roots/<srid>/mount`, `computeHeartbeatFloor()` previously issued a `GET` on that terminal slot on **every single GC round forever**.
   - By caching `{etag, gc_fenced, clean_release}` in `MountTerminalCache` and comparing against the `LIST` ETag, `computeHeartbeatFloor()` skips `GET`s on unchanged terminal slots completely—eliminating **`1,440 × M_term GET`s/day** (**`28,800 GET`s/day** at 20 retired slots; **`144,000 GET`s/day / `4.32M GET`s/month** at 100 retired slots) and keeping `heartbeat_floor` latency $O(M_{\text{live}})$ instead of $O(M_{\text{live}} + M_{\text{historical}})$.
3. **What `RoundFoldSealCache` ([`Altinity/ClickHouse#2996`](https://github.com/Altinity/ClickHouse/pull/2996)) Saves**:
   - In upstream `CasGc.cpp`, a single round read the exact same immutable `fold_seal(snap_generation, snap_attempt)` key **2 times on a `DEFER` round** (`rowDecisionDue` + `listRefPrefix`) and **5 times on a `FOLD` round** (`rowDecisionDue`, `listRefPrefix`, `parent_seal_read`, and twice inside `fold()`), and even issued `404` `GET`s for generation `0`'s non-existent fold seal.
   - Routing `rowDecisionDue()` through `readFoldSeal()` with a per-round `RoundFoldSealCache` (and returning `std::nullopt` immediately when `generation == 0`) guarantees the adopted `fold_seal` is read **at most once per round**—cutting fold-seal `GET`s by **50% on `DEFER` rounds (`2 → 1`)** and **80% on `FOLD` rounds (`5 → 1`)**, and shaving 4 synchronous S3 round-trips off every folding round!

---

## Recap of the 4-Part "Lifecycle of Data in ClickHouse CAS" Arc

- **[Part 1 — Interactive `t=0 → t=9` D3 Primer: From `S3Queue` NDJSON & Materialized Views to Data Parts, Engine Types, Multi-Writer/Multi-Reader Relink, and Latency Bottlenecks](/blog/clickhouse-s3queue-ndjson-to-antalya-cas-deep-dive/)**
- **[Part 2 — Inside `Cas::PartWriteTxn`, `PayloadHybrid` Manifests, `CA_RELINK_COOKIE`, `ServerUUID` Mount Leases, and Why Single-Replica Merge Waiting Stalls Queues](/blog/clickhouse-cas-part-write-relink-source-code-lifecycle/)**
- **Part 3 (This Post) — Zero-Byte Mutations, the 18-Phase Garbage Collector (`CasGc`), Multi-Node Lease Drift, and S3 Request Math**
- **[Part 4 — What Actually Speeds Up `S3Queue` & CAS, What Regressed in Benchmarks, and Lessons from OpenObserve](/blog/clickhouse-cas-speedups-lessons-from-openobserve/)**
- Full Series Index: **[ClickHouse on AWS: Self-Managed from First Principles](/series/clickhouse-on-aws/)**
