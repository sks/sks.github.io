---
layout: post
title: "What a 12-Hour 30 TB/Day Soak ($0.0029/GB) Taught Us About ClickHouse CAS C++ Internals"
date: 2026-11-25 08:30:00 -0800
series: "ClickHouse on AWS: Self-Managed from First Principles"
series_order: 46
mermaid: true
description: "Inside our 9.5-hour 30.4 TB/day ClickHouse CAS soak (5.97 billion rows, 11.8 TB raw NDJSON at $0.0029/GB on Graviton Spot + NVMe): why a fresh-joiner monitor rule aborted the run 3 seconds after the final line, how chinit heals Code 342 TTL drift, and three C++ improvements we built for Altinity ClickHouse (antalya-26.8) to stop idle GC S3 churn, prune fenced ASG mount slots, and survive S3 Suspended Versioning (Code 48)."
image: /assets/images/diagrams/clickhouse/cas-cpp-gc-idle-short-circuit-soak.svg
tags: [clickhouse, cas, c-plus-plus, aws, s3, chinit, altinity, finops, sre]
permalink: /blog/clickhouse-cas-cpp-internals-12h-30tb-soak/
faqs:
  - question: "What is the measured cost per GB of a 30 TB/day self-managed ClickHouse CAS cluster on AWS?"
    answer: "Across a 9-hour-26-minute continuous soak that ingested 11.8 TB of raw NDJSON (5.97 billion rows at 175,770 records/sec = 30.4 TB/day pace) into an 8-writer, 6-reader Graviton *gd Spot + NVMe + CAS cluster, total bottom-up AWS spend was $33.90 Spot-blended ($49.50 upper bound at On-Demand-heavy blend). That equates to $0.0029 per raw wire GB ($2.90/TB, or $0.0057 per million rows) — roughly 9x cheaper than an all-On-Demand non-CAS baseline ($0.026/GB)."
  - question: "Why did an idle ClickHouse CAS cluster continue issuing S3 PUT and GET requests after ingestion stopped?"
    answer: "In Altinity Antalya 26.8, four background GC behaviors continued running even when changed_shards == 0: (1) CasGcScheduler::heartbeatLoop() pulsed gc/hb (GET + PUT) every 15 seconds even when round_in_flight was false; (2) computeHeartbeatFloor() issued a GET on every /mount key under gc/server-roots/ despite LIST already returning each object's ETag; (3) CasFoldSeal was re-fetched three times per round; and (4) shouldDeferRound() forced a full fold() every 9th tick (gc_fold_max_defer_rounds = 8) unconditionally."
  - question: "Why does AWS S3 throw Code 48 (CAS_DELETE_MARKER) even after you suspend S3 Bucket Versioning?"
    answer: "Disabling versioning on an existing S3 bucket transitions it to 'Suspended', not 'Disabled'. On a Suspended S3 bucket, a standard DeleteObject call (without a VersionId) still mints a 'null'-version delete marker and returns the HTTP header 'x-amz-delete-marker: true'. ClickHouse's CasObjectStorageBackend::remove() maps that header to RawRemoval::DeleteMarker, causing CasOperation::removeUnder() and CasProbe to throw CAS_DELETE_MARKER (rethrown as Code 48 NOT_IMPLEMENTED)."
  - question: "How do you prevent ephemeral Auto Scaling Group instances from accumulating dead entries in system.cas_mounts?"
    answer: "Use chinit to bind deterministic ordinal identities (writer-0..N, reader-0..M) so replacements reuse the same cas_server_root_id, and add an ETag-guarded C++ pruner (cas_auto_forget_fenced_empty_after_sec) in CasServerRoot.cpp that deletes mount, epoch, and owner keys once a slot has been gc_fenced beyond the TTL with zero rows in CasRefCatalog and zero objects in manifests/, staging/, or data/."
  - question: "What causes ClickHouse Code 342 METADATA_MISMATCH during a rolling AMI upgrade, and how should a bootstrapper heal it?"
    answer: "Code 342 METADATA_MISMATCH occurs when a newly launched replica's local CREATE TABLE DDL specifies a different table-level TTL (for example, 1 day) than the existing table definition stored in ClickHouse Keeper by an older AMI (for example, 7 days). To self-heal on boot, chinit compares the rendered bootstrap DDL TTL against Keeper and executes an idempotent ALTER TABLE ... MODIFY TTL convergence step before the node begins claiming S3Queue files."
---

One of the easiest ways to fool yourself in infrastructure engineering is to extrapolate a 10-minute benchmark into a monthly cost model.

A 10-minute burst tells you whether your network pipes and CPU cores can clear a spike. It tells you almost nothing about what happens at hour nine—when an Auto Scaling Group (`ASG`) rotates a Spot writer mid-stream, when a table's Time-To-Live (`TTL`) horizon crosses a rolling Machine Image (`AMI`) upgrade, or when the load generator stops and your "idle" storage engine keeps quietly billing Amazon Simple Storage Service (`S3`) API requests in the dark.

Following our [three-generation fleet evolution](/blog/clickhouse-fleet-evolution-non-cas-to-cas-blueprint/) and [100 TB/day architecture simulation](/blog/clickhouse-100tb-day-cas-nvme-spot-data-flow/), we ran a day-scale **30 TB/day soak** (`5.97 billion` rows / `11.8 TB` of raw NDJSON over `9h 26m` of continuous ingest plus a 1-hour drain) on our self-managed AWS cluster powered by **[`chinit`](https://github.com/stackgenhq/chinit)** ([docs](https://stackgenhq.github.io/chinit/)) and Altinity's experimental **Content-Addressed Storage (`CAS`)** build (`antalya-26.8`).

The soak gave us three concrete artifacts worth sharing:
1. **The measured bottom-up cost per gigabyte (`$0.0029/GB` wire, `$2.90/TB`)** with zero lost or duplicate rows across `5.97B` records.
2. **Four operational blind spots** that only surface during multi-hour runs—including why a monitoring script killed the 12-hour generator 3 seconds after its final line at `9h 26m`, and how `Code: 342 METADATA_MISMATCH` blocked fresh replicas until we added an `ALTER`-first boot contract.
3. **Three upstream C++ improvements** we designed directly in the ClickHouse `antalya-26.8` source tree (`src/Disks/ObjectStorages/ContentAddressed*`) to stop idle CAS garbage-collection request churn, auto-prune fenced ASG mount tombstones, and handle AWS S3 `Suspended` bucket versioning (`Code: 48`).

{% include chinit-callout.html %}

**Key takeaways**

- **Measured day-scale cost: `$0.0029/GB` (`$2.90/TB`) of raw log ingest.** Ingesting `11.8 TB` (`5.97B` rows at `175,770 rec/s` = `30.4 TB/day`) across 8 writers + 6 readers on Graviton `*gd` Spot + local NVMe + `1×` S3 CAS cost **`$33.90` Spot-blended** (`$49.50` conservative OD-heavy bound)—roughly **`9×` cheaper** than our earlier `$0.026/GB` all-On-Demand baseline.
- **Monitors must exempt the fresh-joiner attach window.** A health monitor that aborts on `is_readonly = 1` without checking `uptime > 6m` will false-abort the exact second an ASG scales out a fresh replica.
- **Idle CAS pools still burn S3 requests unless you short-circuit four C++ paths.** Suppressing `CasGcScheduler` heartbeats when `!round_in_flight`, caching terminal `/mount` ETags and `CasFoldSeal` reads in memory, and gating `gc_fold_max_defer_rounds` on `changed_shards > 0` collapses idle GC S3 traffic to near zero.
- **Suspending S3 Versioning does not stop `x-amz-delete-marker: true`.** On AWS S3, a `Suspended` bucket still returns a `"null"` delete marker on `DeleteObject`, tripping `CAS_DELETE_MARKER` (`Code: 48`) unless the storage backend distinguishes `Enabled` from `Suspended`.
{: .key-takeaways}

---

![30.4 TB/Day Soak Scorecard and Three Upstream ClickHouse CAS C++ Fixes in antalya-26.8](/assets/images/diagrams/clickhouse/cas-cpp-gc-idle-short-circuit-soak.svg)

---

## 1. The Measured Economics of the 30.4 TB/Day Soak (`$0.0029/GB`)

Because AWS Cost Explorer's daily granularity lags by ~24 hours (and hourly granularity is payer-account opt-in), our soak runner calculates bottom-up cost directly from sampled `instance-hours × blended Spot/On-Demand rate` plus Elastic Block Store (`EBS`), Network Load Balancer (`NLB`), and S3 API telemetry over the `05:44Z → 15:10Z` ingest window and `15:10Z → 16:10Z` drain:

| Metric / Component | Measured Value | Basis & Notes |
|---|---|---|
| **Raw wire volume ingested** | **`11.8 TB` (`11,800 GB`)** | `5,970,000,000` NDJSON records at `175,770 rec/s` avg (`30.4 TB/day` sustained pace) |
| **Columnar & Cold CAS footprint** | **`813 GiB` columnar / `1.65 TB` CAS** | `~14.5×` wire-to-columnar reduction; compacted to `~114` parts per table; `0` lost/duplicate rows |
| **Writers (`m8gd` / `m7gd` / `r8gd.4xlarge`)** | `78 instance-hours` → **`$33.50` OD-heavy** (`~$19.80` Spot-heavy) | Peak `8` writers (`writer-0` On-Demand + `writer-1..7` diversified Graviton `*gd` Spot) |
| **Readers (`m8gd.xlarge` / `r8gd.xlarge`)** | `24 instance-hours` → **`$2.90`** | Peak `6` readers (`2` On-Demand base + `4` Spot readers with local NVMe S3 cache) |
| **Keepers (`3 × t4g.large` On-Demand)** | `39 instance-hours` → **`$2.60`** | Dedicated 3-node Raft quorum (`$0.0675/hr` per node) |
| **EBS + NLB + CloudWatch + S3 Requests** | **`$4.70`** | Hot `gp3` `500 MB/s` metadata disks + S3 Gateway Endpoint (`$0/GB`) + 1 GiB wide-part PUTs |
| **Synthetic Generator (`c8g.4xlarge` Spot)** | `9.5 hours` → **`$5.80`** | External test harness driving S3 staging bucket (`~$0.607/hr`) |
| **Total Run Cost (Spot-Blended / Conservative)** | **`$33.90` / `$49.50`** | `$33.90` Spot-blended cluster cost (`$49.50` upper bound including test generator & OD mix) |
| **Unit Cost per Raw Wire GB** | **`$0.0029 / GB` (`$2.90 / TB`)** | `$0.0042/GB` at conservative upper bound · **`$0.0057` per million log rows** |

At the end of the drain (`18:02Z`), the writer and reader ASGs automatically stepped down to their idle posture (`1` writer + `2` readers), and the synthetic generator instance shut down automatically to save `$0.90/hr`.

---

## 2. Two Multi-Hour Operational Blind Spots (and How We Closed Them)

### Blind Spot A: Why a `-duration 12h` Soak Stopped at `9h 26m`

When we inspected the generator binary at `15:10:14Z`, we initially wondered why a process launched with `-duration 12h` had exited after `9 hours and 26 minutes`.

Checking the generator's Go source (`main.go:124`) cleared the binary immediately: it uses a plain `time.Sleep(*duration)` with no early-exit branch. The culprit was our **external health monitor script** (`monitor_30tb_12h.sh`), which had sent `SIGTERM` to the generator at `15:10:14Z`—three seconds after `writer-4` joined the cluster during a normal ASG scale-out event.

Why? The monitor had a safety rule intended to stop load tests if the cluster lost Keeper quorum:

```bash
# BUG: fires on ANY replica reporting is_readonly=1, even a 10-second-old fresh joiner!
if [[ "$readonly_replicas" -gt 0 ]]; then
  echo "ABORT: readonly replica detected"
  kill -TERM "$GEN_PID"
fi
```

When `writer-4` booted on a fresh EC2 instance, there was a brief 30-to-90-second window while `chinit` attached the table in Keeper and synced the replication log where `system.replicas` reported `is_readonly = 1` and `absolute_delay = 179s`. The monitor sampled during that exact window and pulled the emergency cord.

**The Fix:** Both our soak monitor (`chprobe.sh` v3) and our CloudWatch `ch-replication-stalled` alarm now exempt nodes in their **fresh-joiner attach window**:
- A replica's `is_readonly = 1` or high `absolute_delay` only counts as a stall if the node's `uptime_seconds > 360` (6 minutes) **and** `absolute_delay > uptime_seconds + 300`.
- Our CloudWatch alarm requires `datapoints_to_alarm = 5 out of 5` over a 15-minute window so a single fresh Spot replacement never pages on-call.

### Blind Spot B: `Code: 342 METADATA_MISMATCH` Across Rolling AMI Upgrades

Midway through the morning (`06:45Z`), three newly launched replicas refused to join `default.events` with:

```text
Code: 342. DB::Exception: Metadata on replica is not up to date with common metadata in Zookeeper:
table TTL mismatch (local: TTL toDateTime(timestamp) + toIntervalDay(1), zookeeper: TTL toDateTime(timestamp) + toIntervalDay(7)) (METADATA_MISMATCH)
```

During our [five-round schema convergence brawl](/blog/clickhouse-schema-convergence-five-rounds/), we had made `CREATE TABLE IF NOT EXISTS` idempotent. What we hadn't accounted for was **DDL evolution across rolling AMI upgrades**: Keeper still held the 7-day TTL from the previous day's AMI, while the new golden AMI rendered a 1-day TTL in `bootstrap-ddl.sql`. In ClickHouse, `CREATE TABLE IF NOT EXISTS` does not update an existing Keeper table's TTL—and if a new replica runs `CREATE TABLE` with a different TTL string than Keeper's canonical metadata, ClickHouse rejects the replica with `Code: 342`.

**The Fix (`ALTER`-First Convergence Contract in `chinit`):**
1. **Runtime convergence:** When `chinit` boots a node and sees that a replicated table already exists in Keeper with a different `TTL` expression than the desired spec, it connects via an existing healthy peer (or attaches with the Keeper definition first) and executes an idempotent `ALTER TABLE ... MODIFY TTL ...` once before starting `S3Queue` consumers.
2. **Plan-time guard:** A `tofu plan` check diffs the rendered `bootstrap-ddl.sql` TTL against `variables.tf` so unintended retention drift fails the plan before an AMI rolls.

---

## 3. Three Upstream C++ Fixes for `Altinity/ClickHouse` (`antalya-26.8`)

Once the soak drained and the cluster scaled down to its `1W + 2R` idle posture, we inspected the S3 request logs, `system.cas_mounts`, and the C++ implementation of Content-Addressed Storage in `Altinity/ClickHouse` (`altinity/antalya-26.8`). That source audit produced three targeted C++ improvements (building on our open PR [`Altinity/ClickHouse#2916`](https://github.com/Altinity/ClickHouse/pull/2916) for single-replica volume-aware merge gating and trailing-whitespace tolerance in `ServerUUID::load`).

```mermaid
flowchart TD
    subgraph Fix1["1. CasGcScheduler & CasGc Idle Short-Circuit"]
      A1["Tick fires (every 60s / hb 15s)"] --> A2{"round_in_flight?"}
      A2 -- "false" --> A3["Skip gc/hb GET+PUT pulse"]
      A1 --> A4["LIST gc/server-roots/*/mount"]
      A4 --> A5{"ListedKey::etag matches<br/>cached terminal gc_fenced slot?"}
      A5 -- "yes" --> A6["Skip GET /mount (use cached state)"]
      A6 --> A7{"changed_shards == 0 &&<br/>!graduation_due && catalog ETag same?"}
      A7 -- "yes" --> A8["Stay deferred (do NOT force<br/>fold at gc_fold_max_defer_rounds=8)"]
    end
    style A3 fill:#e8f3ee,stroke:#1f6f50,stroke-width:1.6px
    style A6 fill:#e8f3ee,stroke:#1f6f50,stroke-width:1.6px
    style A8 fill:#e8f3ee,stroke:#1f6f50,stroke-width:1.6px
```

### C++ Improvement 1: Stopping Idle GC Request Churn (`CasGcScheduler.cpp` & `CasGc.cpp`)

Why does an **completely idle** CAS cluster—with zero inserts and zero merges—still issue continuous S3 `GET`, `PUT`, and `LIST` requests every minute?

Reading `CasGcScheduler.cpp` and `CasGc.cpp` line by line revealed four subtle loops:

1. **Unconditional 15-second heartbeat pulses (`CasGcScheduler.cpp:498`):** `CasGcScheduler::heartbeatLoop()` writes `gc/hb` (`GET` + conditional `PUT`) every `hb_interval = interval / 4` (`15 seconds`) even when `round_in_flight == false`. Yet `acquireOrRenewLease()` in `runRegularRound()` already increments `gc/state.lease.seq` once per round interval (`60s`). Pulsing `gc/hb` only while `round_in_flight.load(std::memory_order_acquire)` is `true` preserves dead-leader steal protection during long folds while dropping idle heartbeat `PUT`s to **zero**.
2. **Uncached `/mount` reads despite `LIST` ETags (`CasServerRoot.cpp:1339`):** On every GC tick, `computeHeartbeatFloor()` lists `gc/server-roots/` and then calls `readModifyWrite` (`GET`) on **every** `/mount` key—even though `LIST` already populates `ListedKey::etag` (`CasObjectStorageBackend.cpp:1164`) and terminal (`gc_fenced = true` or clean-release) slots never mutate. Maintaining a leader-local cache of `srid -> {etag, MountLease}` skips the `GET` whenever a terminal slot's `etag` is unchanged.
3. **Triple `CasFoldSeal` fetches (`CasGc.cpp:948`):** A single round called `graduationDue()`, `listRefPrefix()`, and `parent_seal_read`, each issuing a separate `GET` for the exact same `foldSeal` key. Caching the decoded `CasFoldSeal` keyed by `(snap_generation, snap_attempt)` cuts that to at most `1 GET` per generation.
4. **Forced empty folds on the 9th tick (`CasGc.cpp:359`):** `shouldDeferRound()` checked `rounds_since_last_fold_ >= gc_fold_max_defer_rounds` (default `8`) unconditionally. That meant every 9th tick (`9 minutes`), the GC leader forced a full `fold()` and `gc/state` commit even when `changed_shards == 0 && !graduation_due`! Gating `gc_fold_max_defer_rounds` on `changed_shards > 0` (so it only bounds deferred *non-empty* small batches) eliminates periodic empty folds altogether.

### C++ Improvement 2: Auto-Pruning Empty Fenced Mount Slots (`cas_auto_forget_fenced_empty_after_sec`)

When an ephemeral Spot or ASG node using an instance-scoped `cas_server_root_id` terminates permanently, the CAS GC leader fences its lease (`gc_fenced = true`) and `CatalogLifecycleReconciler` drains its `Removing` rows from `cas/ref_catalog`.

However, `gc/server-roots/<srid>/{owner,epoch,mount}` is never removed. Over weeks of Spot churn, `system.cas_mounts` accumulates dozens of dead `gc_fenced` tombstones that every GC round must list and inspect.

While [`chinit`](https://github.com/stackgenhq/chinit) bounds the active roster by assigning deterministic ordinal UUIDs (`writer-0..N`, `reader-0..M`), an upstream C++ pool should also self-clean retired ordinals (for example, when an ASG scales in from `writer-8` down to `writer-1`). We designed `pruneExpiredEmptyFencedServerRoots()` in `CasServerRoot.cpp`, controlled by `<cas_auto_forget_fenced_empty_after_sec>86400</cas_auto_forget_fenced_empty_after_sec>` (default `0` = disabled):

```cpp
// Simplified logic in src/Disks/ObjectStorages/ContentAddressed/CasServerRoot.cpp
for (const auto & [srid, mount_entry] : fenced_candidates)
{
    if (!mount_entry.lease.gc_fenced)
        continue;
    if (now_ms <= mount_entry.lease.expires_at_ms ||
        (now_ms - mount_entry.lease.expires_at_ms) < after_sec * 1000ULL)
        continue;

    // 1. Verify zero catalog ownership (Creating, Live, or Removing)
    if (catalog.hasAnyEntryForNamespace(srid))
        continue;

    // 2. Verify zero storage debris across manifests, staging, and data prefixes
    if (!op.list(layout.casManifestsServerPrefix(srid), /*limit=*/1).keys.empty() ||
        !op.list(layout.stagingPrefix(srid), /*limit=*/1).keys.empty() ||
        !op.list(layout.serverRootDataPrefix(srid), /*limit=*/1).keys.empty())
        continue;

    // 3. Exact-ETag delete in strict order: mount -> epoch -> owner.
    // If any op.remove returns Mismatch (concurrent rejoin), abort immediately.
    if (op.remove(layout.mountKey(srid), mount_entry.etag, Retry::standard()) != RawRemoval::Removed)
        continue;
    op.removeIfPresent(layout.epochKey(srid));
    op.removeIfPresent(layout.ownerKey(srid));
    ProfileEvents::increment(ProfileEvents::CASGCAutoPrunedFencedMounts);
}
```

Deleting `mount` first with an exact ETag match guarantees that if a node with the same `srid` happens to rejoin concurrently and rewrites its mount lease, the ETag check fails with `Mismatch` and the pruner aborts without touching `epoch` or `owner`.

### C++ Improvement 3: Surviving the AWS S3 `Suspended` Versioning Trap (`Code: 48`)

In [What Breaks with ClickHouse CAS](/blog/clickhouse-cas-failure-modes/), we documented one of the sharpest footguns in CAS: **CAS requires an unversioned S3 bucket**, because its conditional ETag CAS protocol assumes `DeleteObject` permanently removes a key rather than creating a versioned delete marker.

Here is the AWS S3 catch that surprises almost every infrastructure team: **once you enable S3 Versioning on a bucket, you can never turn it back to `Disabled`.** Calling `aws s3api put-bucket-versioning --versioning-configuration Status=Suspended` puts the bucket into the **`Suspended`** state.

And on AWS S3, even when a bucket's versioning status is `Suspended`, calling `DeleteObject` (without a `VersionId`) **still creates a `"null"`-version delete marker and returns `x-amz-delete-marker: true` in the response header!**

In `antalya-26.8`:
1. `CasObjectStorageBackend::remove()` inspects the S3 response, sees `created_delete_marker == true`, and returns `RawRemoval::DeleteMarker`.
2. `CasOperation::removeUnder()` (`CasRequests.cpp:596`) treats `RawRemoval::DeleteMarker` as a fatal error and throws `ErrorCodes::CAS_DELETE_MARKER`.
3. At startup, `CasProbe` (`CasProbe.cpp:34`) catches `CAS_DELETE_MARKER` during its 7-step bucket probe and rethrows `ErrorCodes::NOT_IMPLEMENTED` (`Code: 48`)—refusing to boot ClickHouse even if you pass `<skip_access_check>true</skip_access_check>` (because the first real GC delete would throw `CAS_DELETE_MARKER` anyway!).

To allow operators to reuse existing enterprise S3 buckets where versioning was suspended, we added a three-state `BucketVersioningStatus` enum (`Disabled`, `Suspended`, `Enabled`) to `IObjectStorage` and `S3ObjectStorage`, paired with an explicit opt-in setting `<cas_allow_versioning_suspended>true</cas_allow_versioning_suspended>`:

- If `getBucketVersioningStatus() == Enabled`, ClickHouse **always** refuses to mount the CAS pool (`Code: 48`), even if `cas_allow_versioning_suspended` is `true`.
- If `getBucketVersioningStatus() == Suspended` and `cas_allow_versioning_suspended == true`:
  - ClickHouse logs a one-time `LOG_WARNING` at mount reminding the operator to attach an S3 Lifecycle rule with `ExpiredObjectDeleteMarker: true` and `NoncurrentVersionExpiration` so `"null"` delete markers are reaped by S3, and
  - `CasObjectStorageBackend::remove()` maps `created_delete_marker == true` to `RawRemoval::Removed` (since standard `ListObjectsV2` and `GetObject` already treat a delete-marked key as absent/404).

---

## When Not to Run a 30 TB/Day CAS Pool

- **When you cannot tolerate an unversioned (or lifecycle-purged `Suspended`) S3 bucket without an independent backup:** Because every replica in a CAS cluster points at the same `1×` cold S3 objects, S3 Bucket Versioning cannot protect you against a bad `DROP TABLE` or a GC bug on the primary bucket. You **must** pair a CAS pool with an isolated backup bucket—which leads directly to our next post on how `chinit` runs a **22-hour sleeping backup replica** (`backup-0`) on a cron schedule for pennies a day.
