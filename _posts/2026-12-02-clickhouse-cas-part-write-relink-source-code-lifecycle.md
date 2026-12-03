---
layout: post
title: "Lifecycle of Data in ClickHouse CAS (Part 2): Inside Cas::PartWriteTxn, the 7 Relink Gates, ServerUUID Mount Leases, and Why Single-Replica Merge Waiting Stalls Queues"
date: 2026-12-02 12:00:00 -0800
series: "ClickHouse on AWS: Self-Managed from First Principles"
series_order: 50
mermaid: true
description: "A C++ source-code deep dive into Part 2 of the Lifecycle of Data in ClickHouse CAS: how Cas::PartWriteTxn enforces its 11 crash windows, the 7 security and durability gates of DataPartsExchange fetch-by-relink (CA_RELINK_COOKIE), how ServerUUID anchors mount slot leases, and the upstream archaeology of why single-replica merge waiting (ReplicatedMergeTreeMergeStrategyPicker) was abandoned in ClickHouse#34215."
image: /assets/images/diagrams/clickhouse/s3queue-ndjson-to-cas-reader-flow.svg
tags: [clickhouse, cas, antalya, cpp, mergetree, replication, s3, keeper, architecture]
permalink: /blog/clickhouse-cas-part-write-relink-source-code-lifecycle/
faqs:
  - question: "What are the 7 gates of the CAS fetch-by-relink (CA_RELINK_COOKIE) protocol?"
    answer: "In DataPartsExchange.cpp, a zero-byte relink passes seven ordered gates: (1) pool identity match by minted cas_pool_uuid, (2) explicit cas_capabilities=relink_confirm promise rather than protocol version hijacking, (3) single atomic view resolution for both manifest bytes and confirm token, (4) receiver untrusted-wire decode (trusting only the entry list, ignoring sender ManifestRef and namespace), (5) fail-closed confirmExactRef checking the sender's S3 mount slot once, (6) promotion authorized only on literal 'yes', and (7) three-way promote outcome handling (Committed, proven NotCommitted byte-fetch fallback, or Unresolved throw)."
  - question: "Why did upstream ClickHouse abandon the 3-hour remote_fs_execute_merges_on_single_replica_time_threshold setting?"
    answer: "Originally added in ClickHouse#16240 (March 2021) for S3 zero-copy replication, ReplicatedMergeTreeMergeStrategyPicker picked a merge replica by hashing the part name modulo active replicas in Keeper. Because being active in Keeper does not mean the picked replica has the source parts, free merge threads, or merges enabled (SYSTEM STOP MERGES), other replicas could wait up to 3 hours for a replica that could not merge—stalling replication queues and triggering Code: 252 (TOO_MANY_PARTS). In ClickHouse#34215 (February 2022), upstream deleted shouldMergeOnSingleReplicaShared() and left remote_fs_execute_merges_on_single_replica_time_threshold as an unused dead field."
  - question: "Why does a trailing newline in /var/lib/clickhouse/uuid break CAS mount slot identity across restarts?"
    answer: "loadServerUUID() in src/Core/ServerUUID.cpp previously called readUUIDText(uuid, in) followed immediately by assertEOF(in). When an init script or provisioning tool pre-seeded /var/lib/clickhouse/uuid with a trailing newline (37 bytes), assertEOF(in) threw Code: 27 (CANNOT_PARSE_INPUT_ASSERTION_FAILED) and overwrote the file with a random UUIDv4—changing the server's incarnation UUID on every restart and breaking mount-slot continuity. Calling skipWhitespaceIfAny(in) before assertEOF(in) fixes this."
---

In **[Part 1 of the Lifecycle of Data in ClickHouse CAS](/blog/clickhouse-s3queue-ndjson-to-antalya-cas-deep-dive/)**, we walked the interactive **`t=0 → t=9` D3 timeline** from a raw `S3Queue` NDJSON file to a Reader `SELECT` query, defining what **Data Parts**, **8,192-row Granules**, **Sparse Primary Indexes (`primary.idx`)**, **Marks (`.cmrk2`)**, and **synchronous Materialized Views** actually do.

In **Part 2**, we open the C++ source tree of Altinity ClickHouse (`antalya-26.8`) to answer four questions that every senior systems engineer asks once they see the high-level diagram:

1. **What happens if a Writer crashes halfway through publishing a part to S3 (`Cas::PartWriteTxn`)?**
2. **Why is a Reader allowed to adopt a Writer's `BlobRef` content hashes during `CA_RELINK_COOKIE` without even sending a `HEAD` request to S3—and what are the 7 gates that prevent a race with Garbage Collection?**
3. **How does `/var/lib/clickhouse/uuid` (`ServerUUID`) anchor the S3 mount-slot lease checked during relink confirmation?**
4. **If all replicas share the same `1×` S3 CAS pool, why does every replica still run background merges independently instead of waiting for a single replica to merge via `ReplicatedMergeTreeMergeStrategyPicker`?**

{% include chinit-callout.html %}

**Key takeaways**

- **`Cas::PartWriteTxn` has 11 explicit crash windows (`C1–C11`), each with a deterministic cleaner.** No crash window can ever lose committed data or leave a dangling reference to a deleted blob.
- **Fetch-by-Relink (`CA_RELINK_COOKIE`) is protected by a 3-phase seal (`T1 → T2 → T3`) and 7 ordered gates.** The receiver makes its `+1` precommit edge durable in S3 *before* asking the sender to confirm (`confirmExactRef`), and the sender reads its S3 mount slot (`gc/server-roots/<srid>/mount`) once before answering `yes`.
- **`ServerUUID::load` must tolerate trailing whitespace (`Altinity/ClickHouse#2995`).** Provisioning scripts that write a 37-byte newline-terminated `/var/lib/clickhouse/uuid` previously triggered `CANNOT_PARSE_INPUT_ASSERTION_FAILED` and regenerated a random UUID on boot.
- **Independent merges across replicas are safer than a 3-hour hash-picked wait (`Altinity/ClickHouse#2916`).** `ReplicatedMergeTreeMergeStrategyPicker` picks a replica by `CityHash64(zk_path + part_name) % active_replicas` without checking if that replica has `SYSTEM STOP MERGES` or missing source parts; independent merges are 100% deterministic and automatically deduplicate at the `XXH3-128` blob layer in S3.
{: .key-takeaways}

---

## 1. Inside `Cas::PartWriteTxn`: Why the 4 Steps Cannot Be Reordered

In [Part 1](/blog/clickhouse-s3queue-ndjson-to-antalya-cas-deep-dive/) (`t=4` and `t=5`), we saw `Cas::PartWriteTxn` (`src/Disks/DiskObjectStorage/MetadataStorages/ContentAddressed/Pool/CasPartWriteTxn.cpp`) publish a new Data Part in four steps:

```text
Step 1: stageManifest   (PUT cas/manifests/<srid>/.../<ord>.zst, If-None-Match: *)
Step 2: precommitAdd    (PUT cas/ns/stream/<life_id>/_log/<txn1>.zst, +1 Precommit edge)
Step 3: putBlob fan-out (64 threads: HEAD blobs/<algo>/... -> PUT or 0-byte adopt)
Step 4: promote         (PUT cas/ns/stream/<life_id>/_log/<txn2>.zst, Precommit -> Committed)
```

Why is **`stageManifest → precommitAdd`** executed *before* **`putBlob`**? In almost every naïve content-addressed storage design, engineers upload the data blobs first and write the manifest/reference last.

If you upload or check blobs *before* publishing a durable reference in a multi-writer pool with background Garbage Collection, you hit a fatal Time-of-Check to Time-of-Use (**TOCTOU**) race:

```mermaid
sequenceDiagram
    autonumber
    participant W as Writer (Naïve Blob-First Order)
    participant S3 as Shared S3 CAS Pool
    participant GC as Background CAS GC Leader

    Note over W,GC: ❌ WHY NAÏVE "UPLOAD BLOBS FIRST, WRITE REF LAST" LOSES DATA
    W->>S3: 1. HEAD blobs/xxh3/a1/a1b2... -> 200 OK (Blob exists from an old part!)
    Note over W: Writer decides to reuse blob a1b2... without re-uploading
    GC->>S3: 2. GC folds ref-logs: old part was just dropped, and Writer has NO ref in S3 yet!
    GC->>S3: 3. GC sees in-degree(a1b2...) == 0 -> DELETES blobs/xxh3/a1/a1b2...!
    W->>S3: 4. Writer commits manifest & ref pointing to a1b2... -> DANGLING REFERENCE (DATA LOSS!)
```

Now look at how `Cas::PartWriteTxn`'s **`stageManifest → precommitAdd → putBlob → promote`** order makes that race impossible:

```mermaid
sequenceDiagram
    autonumber
    participant W as Writer (Antalya Cas::PartWriteTxn)
    participant S3 as Shared S3 CAS Pool
    participant GC as Background CAS GC Leader

    Note over W,GC: ✅ WHY "PRECOMMIT REF (+1) BEFORE BLOB HEAD/ADOPT" IS PROVABLY SAFE
    W->>S3: 1. stageManifest: PUT cas/manifests/writer-0/.../000001.zst (lists BlobRef a1b2...)
    W->>S3: 2. precommitAdd: PUT cas/ns/stream/<life>/_log/<txn1>.zst (+1 Precommit edge to 000001.zst)
    Note over S3,GC: From this instant on, ANY GC fold that starts will read _log/<txn1>.zst<br/>and count +1 in-degree on blob a1b2...!
    W->>S3: 3. putBlob: HEAD blobs/xxh3/a1/a1b2... -> 200 OK (ETag = T1)
    W->>S3: 4. putBlob: GET blob-intents/xxh3/a1/a1b2.../etag/T1 -> 404 Not Found
    Note over W: Because no deletion intent existed AFTER our +1 precommit was already durable,<br/>GC neither condemned T1 before our +1 nor can condemn it after! Safe to adopt with 0-byte upload!
    W->>S3: 5. promote: PUT cas/ns/stream/<life>/_log/<txn2>.zst (Precommit -> Committed)
```

### The 11 Crash Windows of `Cas::PartWriteTxn` (and Who Cleans Each One)

Because a `PartWriteTxn` spans multiple S3 requests without an external coordinator, every single point where `clickhouse-server` could crash (or lose its mount lease) is explicitly accounted for in `docs/en/antalya/cas/architecture/part-lifecycle.md`:

| Window | Where the Writer Crashed | What Is Left in S3 | Who Cleans It Up (Zero Data Loss, Zero Leaks) |
|---|---|---|---|
| **C1** | During Phase A staging (before Step 1) | Local scratch files (or `staging/<srid>/` objects) | Local scratch deleted on startup; `staging/<srid>/` swept by next mount of `<srid>`. |
| **C2** | After Step 1 (`stageManifest`), before Step 2 (`precommitAdd`) | Unreferenced `.zst` manifest body (0 ref edges) | Writer best-effort delete, backed up by the hourly **Orphan-Manifest Sweep** (`cas_orphan_manifest_sweep_interval_sec = 3600`). |
| **C3–C5** | During Step 2 (`precommitAdd`) or Step 3 (`putBlob` fan-out) | A `Precommit` binding + partially uploaded blobs | Writer `abandon` appends a `-1` removal record; if the writer process died, a fenced successor's **Stale-Precommit Sweep** removes precommits from older `writer_epoch`s, and GC reclaims the blobs once the `-1` folds. |
| **C6 / C10** | Step 4 (`promote` `PUT`) landed in S3, but writer crashed before registering part in Keeper | A `Committed` ref in S3 that ClickHouse Keeper does not know about | On restart, `ReplicatedMergeTree` sees the part has no Keeper `/replicas/<r>/parts/` znode, detaches it as `ignored_<part>`, and drops its CAS ref. |

---

## 2. The 7 Gates of Fetch-by-Relink (`CA_RELINK_COOKIE`) and `ServerUUID`

When `reader-0` sees `GET_PART 202612_1_1_0` in ClickHouse Keeper (`t=7` in our D3 timeline) and fetches the part from `writer-0` via `DataPartsExchange.cpp`, it executes the 3-phase handshake (`Offer → T1 Precommit → T2 Confirm → T3 Promote`).

Why does `DataPartsExchange.cpp` enforce **7 distinct gates** during that handshake?

```mermaid
flowchart TD
    Offer["Reader -> Sender: GET part 202612_1_1_0<br/>cas_pool_uuid=&lt;uuids&gt;, cas_capabilities=relink_confirm"]
    --> G1{"Gate 1: Pool Identity<br/>Does sender's disk cas_pool_uuid<br/>match receiver's list?"}
    G1 -- "No" --> ByteFallback["Stream ordinary column bytes over HTTP"]
    G1 -- "Yes" --> G2{"Gate 2: Capability Promise<br/>Did receiver send<br/>cas_capabilities=relink_confirm?"}
    G2 -- "No" --> ByteFallback
    G2 -- "Yes" --> G3["Gate 3: Single-View Resolution<br/>Sender resolves manifest bytes + cas_source_token<br/>from the EXACT SAME in-memory ref view"]
    G3 --> G4["Gate 4: Untrusted Wire Decode (Phase T1)<br/>Receiver ignores sender ManifestRef & namespace;<br/>validates entry paths, stages fresh local manifest,<br/>and appends durable +1 Precommit in its own ref-log"]
    G4 --> G5{"Gate 5: Fail-Closed Mount-Slot Confirm (Phase T2)<br/>POST cas_confirm=&lt;token&gt;<br/>Sender checks ref in RAM + does 1 GET on<br/>gc/server-roots/&lt;sender_srid&gt;/mount"}
    G5 -- "Lease lost / UUID mismatch / timeout" --> G6No["Gate 6: Answer != 'yes' (unproven)<br/>Throw local NETWORK_ERROR & retry queue later"]
    G5 -- "Mount slot still held by sender's ServerUUID & renewer" --> G6Yes["Gate 6: Literal 'yes'"]
    G6Yes --> G7["Gate 7: Three-Way Promote (Phase T3)<br/>• Committed -> Part live on Reader (0 data bytes moved!)<br/>• Proven NotCommitted -> Bounded fallback to byte fetch<br/>• Unresolved -> Throw & retry (never double-publish)"]
```

### Why Gate 5 Reads `gc/server-roots/<srid>/mount` (and How `ServerUUID` Ties In)

Look closely at **Gate 5 (`Phase T2: confirmExactRef`)** documented in commit `2818fb7f954` (*"Document the mount slot read of the relink confirm"*):
- Suppose `writer-0` suffered a 60-second JVM-style pause or network partition right after sending the relink offer to `reader-0`.
- During that pause, the CAS GC Leader observed `writer-0`'s mount lease expire and **fenced out** `writer-0` (`gc_fenced = true` in `gc/server-roots/writer-0/mount`), or a replacement `writer-0` instance booted and claimed epoch `E + 1`.
- If the paused `writer-0` answered `POST cas_confirm` purely from its own stale RAM without checking S3, it could answer `yes` after its mount was fenced and its part was dropped!
- Therefore, before answering `yes`, `confirmExactRef` executes **one single-attempt `GET` on `s3://cas-pool/gc/server-roots/writer-0/mount`** and verifies that the mount slot **still holds the exact lease body written by this `writer-0` incarnation's `ServerUUID` (`/var/lib/clickhouse/uuid`) and renewer**.

### The `ServerUUID::load` Trailing-Newline Trap ([`Altinity/ClickHouse#2995`](https://github.com/Altinity/ClickHouse/pull/2995))

That mount-slot verification also explains why [`Altinity/ClickHouse#2995`](https://github.com/Altinity/ClickHouse/pull/2995) (split out from [`Altinity/ClickHouse#2916`](https://github.com/Altinity/ClickHouse/pull/2916)) matters for CAS deployments:

In `src/Core/ServerUUID.cpp`:
```cpp
UUID loadServerUUID(const fs::path & server_uuid_file, Poco::Logger * log)
{
    if (fs::exists(server_uuid_file))
    {
        try
        {
            UUID uuid;
            ReadBufferFromFile in(server_uuid_file);
            readUUIDText(uuid, in);
            skipWhitespaceIfAny(in); // <-- Added in Altinity/ClickHouse#2995
            assertEOF(in);
            return uuid;
        }
        catch (...)
        {
            LOG_ERROR(log, "Cannot read server UUID from file {}: {}. Will overwrite it", ...);
        }
    }
    // Generates a random UUIDv4 and overwrites /var/lib/clickhouse/uuid!
```
When an operator, Ansible playbook, or init script pre-seeds `/var/lib/clickhouse/uuid` using `echo "$UUID" > /var/lib/clickhouse/uuid` or `uuidgen > /var/lib/clickhouse/uuid`, the file is **37 bytes** (`36`-byte UUID + `\n`). Without `skipWhitespaceIfAny(in)`, `assertEOF(in)` threw `Code: 27 (CANNOT_PARSE_INPUT_ASSERTION_FAILED)` and silently overwrote `/var/lib/clickhouse/uuid` with a random `UUIDv4`—changing `ServerUUID::get()` on restart!

---

## 3. Why Every Replica Merges Independently on CAS (Lessons from `Altinity/ClickHouse#2916`)

At **`t=9`** in our D3 timeline, `202612_1_1_0` and `202612_2_2_0` are merged into `202612_1_2_1`.
A very natural idea (which we explored in [`Altinity/ClickHouse#2916`](https://github.com/Altinity/ClickHouse/pull/2916)) is:

> *"Since `reader-0..5` and `writer-1..9` can relink a merged part from `writer-0` via `CA_RELINK_COOKIE` in 0 data bytes, why not tell `ReplicatedMergeTreeMergeStrategyPicker` to run the merge on only **one** replica (using `remote_fs_execute_merges_on_single_replica_time_threshold`, which defaults to 3 hours) while all other replicas wait and relink the result?"*

Mikhail Filimonov (`@filimonov` — who originally authored `ReplicatedMergeTreeMergeStrategyPicker` in [`ClickHouse/ClickHouse#16424`](https://github.com/ClickHouse/ClickHouse/pull/16424) back in November 2020 and designed Antalya's CAS engine) reviewed [`Altinity/ClickHouse#2916`](https://github.com/Altinity/ClickHouse/pull/2916#issuecomment-7328564389) and shared the full historical context of why **independent merges on all replicas remain the right production choice**:

```mermaid
flowchart TD
    MergeEntry(["Keeper emits MERGE_PARTS: 202612_1_1_0 + 202612_2_2_0 -> 202612_1_2_1<br/>source_replica = writer-0"])
    --> Choice{"Merge Execution Strategy"}

    Choice -- "Path A: Every Replica Merges Independently<br/>(Current Production Default)" --> AllMerge["• writer-0..N & reader-0..M each merge locally when ready<br/>• MergeTree merges are 100% deterministic -> identical output bytes<br/>• Identical output bytes = identical XXH3-128 hashes!<br/>• CAS deduplicates the resulting blobs in S3 automatically (1.00× storage)<br/>• If any replica finishes early while another hasn't started, peers can still fetch-by-relink<br/>✅ ZERO risk of one stalled replica blocking the cluster!"]

    Choice -- "Path B: ReplicatedMergeTreeMergeStrategyPicker<br/>(3-Hour Single-Replica Hash Wait)" --> HashPick["pickReplicaToExecuteMerge(entry):<br/>hash = CityHash64(zk_path + '202612_1_2_1')<br/>picked = active_replicas[hash % N]"]

    HashPick --> PickedBad{"What if the hash-picked replica has:<br/>1. SYSTEM STOP MERGES<br/>2. Saturated merge thread pool<br/>3. Missing source_parts (fetch lag)?"}

    PickedBad -- "Disaster Scenario" --> Stall3h["🚨 ALL other replicas postpone the merge in<br/>ReplicatedMergeTreeQueue::shouldExecuteLogEntry for up to 3 HOURS!<br/>-> Unmerged parts pile up across the cluster -> Code: 252 (TOO_MANY_PARTS)!"]
```

### The 5 Codebase & Historical Facts Behind `@filimonov`'s Review

1. **Why `remote_fs_execute_merges_on_single_replica_time_threshold` Was Dead Code in `ReplicatedMergeTreeMergeStrategyPicker.cpp`**:
   - In **November 2020** ([`ClickHouse/ClickHouse#16424`](https://github.com/ClickHouse/ClickHouse/pull/16424)), `@filimonov` created `ReplicatedMergeTreeMergeStrategyPicker` and `execute_merges_on_single_replica_time_threshold` for **short ~60-second waits** on tiny quorum-inserted parts (where a bad hash pick costs at most 1 minute).
   - In **March 2021** ([`ClickHouse/ClickHouse#16240`](https://github.com/ClickHouse/ClickHouse/pull/16240)), S3 zero-copy replication added `remote_fs_execute_merges_on_single_replica_time_threshold` with a **3-hour (`3 * 60 * 60`) default** and a helper `shouldMergeOnSingleReplicaShared(entry)`.
   - In **February 2022** ([`ClickHouse/ClickHouse#34215`](https://github.com/ClickHouse/ClickHouse/pull/34215), commit `bc2d0ee7c7c`), upstream realized the 3-hour hash-picker wait caused severe queue stalls when the hash-picked replica couldn't merge. Upstream **deleted `shouldMergeOnSingleReplicaShared()`** and replaced it with ephemeral Keeper locks (`tryCreateZeroCopyExclusiveLock`), but forgot to delete the `remote_fs_execute_merges_on_single_replica_time_threshold` member variable in `ReplicatedMergeTreeMergeStrategyPicker.h`!
2. **Waking Up a 3-Hour Default Changes Every CAS Table on Upgrade**:
   - Because `remote_fs_execute_merges_on_single_replica_time_threshold` still defaults to `3 * 60 * 60` (`10800s`) in `MergeTreeSettings.cpp`, wiring it back into `shouldMergeOnSingleReplica()` silently turns on a 3-hour single-replica merge wait on every CAS table with zero configuration change.
3. **The Tiered `Hot (NVMe) → Cold (CAS)` Cross-Tier Blind Spot**:
   - In `ReplicatedMergeTreeQueue::shouldExecuteLogEntry()`, space reservation (`storage.balancedReservation()`) has **not happened yet**—it only runs later inside `MergeFromLogEntryTask::prepare()`.
   - Checking whether `entry.source_parts` reside on a CAS disk misses the biggest merges on a tiered policy: merges whose **source parts are on the local hot NVMe disk** but whose **merged output part crosses the size/TTL threshold onto the cold CAS disk**!
4. **The `supportZeroCopyReplication()` Leak Onto Plain S3 Disks**:
   - On any `DiskObjectStorage` (including plain non-CAS S3 disks), `supportZeroCopyReplication()` returns `true`—so checking `isContentAddressed() || supportZeroCopyReplication()` accidentally re-enables the abandoned 3-hour wait on zero-copy tables and mixed CAS + plain S3 policies.
5. **`@filimonov`'s Idea for Future Short-Wait Merge Coordination (`entry.source_replica`)**:
   - If single-replica merge coordination is revisited in the future, instead of picking a random active replica via `CityHash64(zk_path + new_part_name) % active_replicas`, every `MERGE_PARTS` log entry in Keeper **already records `entry.source_replica`**—the replica that assigned the merge!
   - By definition, at the moment `source_replica` assigned the merge, it was alive, had all the `source_parts`, and did **not** have `SYSTEM STOP MERGES` active (which is why `MergeFromLogEntryTask.cpp:113` already uses `entry.source_replica` for `MergeType::TTLRecompress`).

---

## What's Next in Part 3

Now that a part has been parsed from `S3Queue`, published via `Cas::PartWriteTxn`, relinked across `reader-0..M` via `CA_RELINK_COOKIE`, and compacted by background merges, **how do outdated parts and unreferenced blobs actually get deleted from the shared S3 CAS pool without race conditions or S3 API storms?**

Continue to **[Part 3 — Background Merges, Zero-Byte Mutations, the 18-Phase CAS Garbage Collector (`CasGc`), Multi-Node Lease Drift, and S3 Request Math](/blog/clickhouse-cas-merges-mutations-18-phase-gc-lifecycle/)**.
