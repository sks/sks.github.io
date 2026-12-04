---
layout: post
title: "The 22-Hour Sleeping Backup Replica: Cron-Woken ClickHouse Backups with chinit to Survive Shared-Bucket CAS Blast Radius"
date: 2026-11-27 09:00:00 -0800
series: "ClickHouse on AWS: Self-Managed from First Principles"
series_order: 47
mermaid: true
description: "Content-Addressed Storage (CAS) cuts ClickHouse cold S3 costs from R× to 1×, but turns one unversioned S3 bucket into a shared failure domain. Here is how chinit v0.2.49 implements a cron-woken on-demand backup replica (StatefulSet 0 ↔ 1 pattern) that sleeps 22 hours a day, wakes at 02:00 UTC, snapshots into an isolated versioned bucket, scales back to 0, and sweeps orphaned EBS volumes."
image: /assets/images/diagrams/clickhouse/sleeping-backup-replica-chinit-lifecycle.svg
tags: [clickhouse, chinit, cas, aws, s3, backups, finops, sre, terraform]
permalink: /blog/clickhouse-sleeping-backup-replica-chinit-cas/
faqs:
  - question: "Why does a ClickHouse CAS cluster need an independent backup replica if S3 already has 99.999999999% durability?"
    answer: "S3's 11-nines durability protects against hardware disk failure inside AWS data centers; it does not protect you when all 9 writers and 6 readers share a single 1x unversioned Content-Addressed Storage (CAS) bucket. Because CAS requires S3 Bucket Versioning to be Disabled (or Suspended with delete-marker purging), an accidental DROP TABLE, a bad schema migration, or a CAS garbage-collection bug destroys the shared cold pool across every replica simultaneously. An independent backup written to a separate, versioned S3 bucket is mandatory."
  - question: "Why not run clickhouse-backup directly on one of the live writer or reader nodes?"
    answer: "At 30–100 TB/day, writers are continuously running high-throughput S3Queue ingestion and 1 GiB MergeTree compactions, while readers are sized for low-latency NLB queries on Spot instances that can be reclaimed with 2 minutes' notice. Running a heavy remote backup upload on a writer competes for disk and network bandwidth; running it on a Spot reader risks mid-backup preemption. A dedicated backup-0 replica isolates the backup workload completely from both ingest and user queries."
  - question: "How does chinit run an on-demand backup replica without Kubernetes or AWS Lambda?"
    answer: "chinit embeds a POSIX cron-to-systemd converter (CronToCalendar in spec.go) on the pinned On-Demand coordinator node (writer-0). At the scheduled cron time (for example, '0 2 * * *' -> '*-*-* 02:00:00 UTC'), writer-0 runs 'chinit backup-wake', which sets the backup Auto Scaling Group's desired_capacity from 0 to 1. When backup-0 boots, it catches up via ClickHouse Keeper, runs clickhouse-backup into an isolated versioned S3 bucket, flushes its logs, releases its DynamoDB lease, and scales its own ASG back from 1 to 0."
  - question: "How do you prevent the backup replica from consuming raw files from S3Queue during its wake window?"
    answer: "chinit applies role-scoped DDL during schema bootstrap. When a node boots with role = 'backup' (backup-0), chinit creates all ReplicatedMergeTree target tables and lookup dictionaries so the node replicates committed data from Keeper, but intentionally skips creating the S3Queue engine tables and their attached Materialized Views."
  - question: "How much money does a sleeping backup replica save compared to a 24/7 backup node?"
    answer: "A dedicated 24/7 m8gd.4xlarge backup instance costs roughly $344/month (730 hours). Because a daily incremental backup via zero-byte CAS relink and clickhouse-backup --diff-from-remote finishes in 45–90 minutes, scaling backup-0 to 0 for the remaining ~22.5 hours a day reduces backup EC2 compute by ~93% (to ~$21/month, or ~$0.70/day)."
---

When you switch a self-managed ClickHouse cluster from stock `ReplicatedMergeTree` on S3 to **Content-Addressed Storage (`CAS`)**, you trade away your implicit safety net.

In a non-CAS cluster, `writer-0`, `writer-1`, and `reader-0` each write their own isolated copy of every cold data part under `{replica}/` in S3—and you can leave **S3 Bucket Versioning** enabled on the bucket. Storing `R` copies is horribly expensive at **30–100 TB/day** ([costing $44,941/month extra at 10 replicas](/blog/clickhouse-100tb-day-cas-nvme-spot-data-flow/)), which is why we adopted CAS to collapse cold storage to **`1.00×`**.

But as we highlighted in [What Breaks with ClickHouse CAS](/blog/clickhouse-cas-failure-modes/), collapsing `R` copies into a single `1×` content-addressed pool creates a **single blast-radius domain**:
1. CAS requires **S3 Bucket Versioning to be Disabled** (or `Suspended` with delete-marker purging, as we fixed in [our C++ `antalya-26.8` patch](/blog/clickhouse-cas-cpp-internals-12h-30tb-soak/)).
2. Every writer and reader points to the exact same `XXH3-128` content-hashed blobs in S3.
3. If an engineer runs an unintended `DROP TABLE`, or an experimental CAS garbage-collection fold deletes a live manifest, S3's 11-nines hardware durability will not save you. All 15 replicas lose the data at the exact same millisecond.

The non-negotiable requirement for running CAS in production is an **out-of-band backup written to a separate, versioned S3 bucket**.

Yet nobody wants to pay **$344/month** (`730 hours/month` of an On-Demand `m8gd.4xlarge`) to keep a dedicated `backup-0` EC2 instance burning electricity 24 hours a day just so it can run a 45-minute `clickhouse-backup` job at 2:00 a.m. And running backups directly on a live writer (stealing disk/network bandwidth from 30 TB/day compactions) or on a Spot reader (which EC2 can reclaim mid-upload with 2 minutes' notice) violates role isolation.

Here is how we solved that in **[`stackgenhq/chinit`](https://github.com/stackgenhq/chinit)** (`v0.2.49+`, [documentation](https://stackgenhq.github.io/chinit/)): a **22-hour sleeping backup replica (`StatefulSet 0 ↔ 1` pattern)** that scales out on a POSIX cron schedule, catches up via Keeper in seconds, ships an incremental snapshot to an isolated versioned S3 bucket, scales itself back to zero, and sweeps orphaned EBS volumes—with zero Kubernetes and zero AWS Lambda glue.

{% include chinit-callout.html %}

**Key takeaways**

- **Shared-pool storage demands an isolated-bucket backup.** When all replicas share one unversioned `1×` CAS bucket, your backup must land in a **second S3 bucket with S3 Versioning enabled** (and optional Object Lock).
- **Don't pay 730 hours/month for a 1-hour nightly job.** Keeping the `backup` Auto Scaling Group at `desired_capacity = 0` for 22.5 hours a day cuts backup EC2 compute by **`~93%`** (`~$344/mo → ~$21/mo`).
- **Keep orchestration inside the single Go binary.** `chinit` converts standard 5-field POSIX cron strings (`"0 2 * * *"`) into systemd `OnCalendar` timers on pinned On-Demand `writer-0`, which wakes the `backup` ASG via `chinit backup-wake` without external Lambda functions or EventBridge rules.
- **Role-scoped DDL + orphan EBS sweeps make `0 ↔ 1` churn safe.** `backup-0` skips `S3Queue` ingest DDL so it never steals staged files from writers, and `writer-0` periodically reaps detached `available` EBS volumes left behind by scale-in or Spot churn.
{: .key-takeaways}

---

![The 22-Hour Sleeping Backup Replica Lifecycle with chinit v0.2.49](/assets/images/diagrams/clickhouse/sleeping-backup-replica-chinit-lifecycle.svg)

---

## Why Not Use an AWS Lambda Function or EventBridge Rule?

When we first sketched on-demand scaling for `backup-0`, the standard AWS reflex was: *"Let's add an EventBridge Scheduler rule, an AWS Lambda function in Python or Go, an IAM role for the Lambda, a CloudWatch log group for the Lambda, and a Step Function to poll when the backup finishes and scale the ASG back to 0."*

We rejected that design for the same reason we [dissolved `chinit`'s companion CLI into one binary](/blog/chinit-dissolve-second-binary/) and [ported `chinit` to Azure VMSS](/blog/chinit-azure-portability-audit/):

1. **Every external cloud primitive breaks multi-cloud portability.** An EventBridge + Lambda backup scheduler works on AWS EC2 and requires a complete rewrite (Azure Functions + Logic Apps) on Azure VMSS.
2. **Split-brain state between the scheduler and the database.** A Lambda function scaling an ASG back to `0` on a blind 2-hour timer can kill `backup-0` at minute 119 while `clickhouse-backup` is 98% done uploading a large backfill. Only the `backup-0` node itself knows the exact second `clickhouse-backup` exits `0`.
3. **We already have a permanent On-Demand coordinator inside the cluster.** As we explained in our [100 TB/day Spot architecture](/blog/clickhouse-100tb-day-cas-nvme-spot-data-flow/), **`writer-0` is pinned On-Demand** (`writer_spot_on_demand_base_capacity = 1`) specifically so the cluster always has one non-preemptible ordinal-0 node running `chinit` maintenance timers.

---

## Stage 1: Declarative Cron in `chi.yaml` and `CronToCalendar` in Go

In `chinit`, the entire backup contract lives in the declarative cluster specification (`chi.yaml` / Terraform variables):

```yaml
backup:
  enabled: true
  on_demand: true
  schedule: "0 2 * * *"          # Standard 5-field POSIX cron (02:00 UTC daily)
  bucket: "acme-ch-prod-backups" # Isolated S3 bucket with S3 Versioning = Enabled
  region: "us-west-2"
  retention_days: 14
  max_runtime_minutes: 180       # Fail-safe auto-scale-in ceiling
```

When `chinit` boots **ordinal-0 of the writer pool (`writer-0`)** and sees `backup.enabled && backup.on_demand`, it converts the 5-field POSIX cron expression (`minute hour dom month dow`) into a native `systemd.time(7)` `OnCalendar` expression via `CronToCalendar` (`internal/chinit/domain/model/spec.go`) and installs `chinit-backup-wake.timer`:

```go
// CronToCalendar converts a 5-field POSIX cron ("0 2 * * *") into a
// systemd OnCalendar specification ("*-*-* 02:00:00 UTC").
func CronToCalendar(cronExpr string) (string, error) {
	fields := strings.Fields(strings.TrimSpace(cronExpr))
	if len(fields) != 5 {
		return "", fmt.Errorf("expected 5-field cron expression, got %d fields in %q", len(fields), cronExpr)
	}
	minField, hourField, domField, monField, dowField := fields[0], fields[1], fields[2], fields[3], fields[4]

	dowPrefix := ""
	if dowField != "*" {
		dowPrefix = normalizeDayOfWeek(dowField) + " "
	}
	datePart := fmt.Sprintf(" *-%s-%s", normalizeCalendarField(monField), normalizeCalendarField(domField))
	timePart := fmt.Sprintf("%s:%s:00 UTC", padTimeField(hourField), padTimeField(minField))

	return strings.TrimSpace(dowPrefix + datePart + " " + timePart), nil
}
```

At `02:00:00 UTC`, `systemd` on `writer-0` triggers `chinit backup-wake`. That command calls the cloud compute adapter (`SetDesiredCapacity(ctx, backupASG, 1)`) and logs a structured `slog` JSON event.

---

## Stage 2: Role-Scoped Boot and Zero-Byte CAS Catch-Up on `backup-0`

Two minutes after `writer-0` wakes the `backup` ASG, a fresh EC2 instance launches and runs `chinit bootstrap` with `role = "backup"`.

Four things happen during `backup-0`'s boot that make it behave differently from a writer or a reader:

1. **Deterministic Lease & Server UUID (`backup-0`):** `chinit` claims the `backup-0` lease in DynamoDB and writes the deterministic 36-byte RFC 4122 v5 UUID (`sha1(cluster + "/backup/backup-0")`) to `/var/lib/clickhouse/uuid` before `clickhouse-server` starts—preventing the [`Code: 246` fresh-EBS CAS collision](/blog/clickhouse-fleet-evolution-non-cas-to-cas-blueprint/) across nightly scale-out cycles.
2. **Role-Scoped Schema Convergence (Skipping `S3Queue`):** Remember Round 5 of our [five-round schema convergence brawl](/blog/clickhouse-schema-convergence-five-rounds/): if `backup-0` created the `S3Queue` engine tables and their attached Materialized Views, it would immediately start claiming raw NDJSON files from the staging bucket—competing with writers and holding files hostage when it scales back to `0`! Because its role is `backup`, `chinit` creates only the `ReplicatedMergeTree` data tables and dictionaries.
3. **Excluded from Load Balancers:** The `backup` ASG is attached to zero NLB target groups, so `backup-0` never receives production reader queries or direct HTTP inserts.
4. **2.5-Second Cold Catch-Up + Hot Delta Sync:** When `backup-0` attaches its `ReplicatedMergeTree` tables to ClickHouse Keeper:
   - Every cold part in the shared `1×` CAS pool attaches in **2 to 3 seconds** via a zero-byte `CA_RELINK_COOKIE` pointer (0 bytes downloaded from S3 during attach).
   - Recent hot parts (still sitting on the writers' local hot disks prior to cold TTL age-off) stream over intra-AZ TCP `:9010`.
   - `chinit backup-daily` executes `SYSTEM SYNC REPLICA db.table LIGHTWEIGHT` across every replicated user table to confirm `backup-0` is caught up to the Keeper log head before starting the snapshot.

```mermaid
sequenceDiagram
    participant W0 as writer-0 (Pinned On-Demand)
    participant ASG as AWS Backup ASG (0 ↔ 1)
    participant B0 as backup-0 (On-Demand Replica)
    participant KPR as ClickHouse Keeper + Peers
    participant S3B as Isolated Versioned Backup S3

    Note over W0: 02:00:00 UTC systemd OnCalendar fires
    W0->>ASG: chinit backup-wake -> SetDesiredCapacity(1)
    ASG->>B0: Launch EC2 instance
    B0->>B0: chinit bootstrap (claim backup-0 lease, skip S3Queue DDL)
    B0->>KPR: Attach ReplicatedMergeTree tables + SYSTEM SYNC REPLICA
    KPR-->>B0: Zero-byte CAS relink (cold) + :9010 sync (hot)
    B0->>S3B: clickhouse-backup create_remote --diff-from-remote
    S3B-->>B0: Snapshot uploaded via free S3 Gateway Endpoint
    B0->>B0: Prune local shadow + SYSTEM FLUSH LOGS + release lease
    B0->>ASG: Self scale-in -> SetDesiredCapacity(0)
    Note over ASG: 03:15 UTC -> 02:00 UTC next day ($0/hr EC2)
```

---

## Stage 3: Incremental Snapshot to an Isolated Versioned S3 Bucket and Self-Scale to Zero

Once `backup-0` is synced, `chinit backup-daily` runs `clickhouse-backup`:

1. **`create_remote --diff-from-remote`:** Compares the current part checksums against the previous night's backup in `s3://acme-ch-prod-backups/` and uploads only the new or merged parts generated in the last 24 hours.
2. **Traffic rides the free S3 Gateway Endpoint:** Because the backup bucket resides in the same AWS region (`us-west-2`, guarded by the same [plan-time region check](/blog/s3-gateway-endpoint-30tb-day/) as our primary buckets), copying terabytes into the isolated backup bucket costs **$0.00/GB in network transfer**.
3. **True blast-radius isolation:** Unlike the primary CAS bucket, `s3://acme-ch-prod-backups/` has **S3 Bucket Versioning = `Enabled`** (and optional S3 Object Lock / cross-account replication). Even if a bug wipes the primary CAS pool at 11:00 a.m., the backup bucket holds immutable, point-in-time part snapshots completely decoupled from CAS metadata.
4. **Deterministic Teardown (`1 → 0`):** Whether the backup succeeds or hits its hard `max_runtime_minutes` safety ceiling:
   - `backup-0` cleans up its local `/var/lib/clickhouse/shadow/` directory,
   - executes `SYSTEM FLUSH LOGS` so its final `system.text_log` and OpenTelemetry metrics ship to CloudWatch,
   - releases its `backup-0` lease in DynamoDB, and
   - calls `SetDesiredCapacity(ctx, backupASG, 0)` to terminate itself cleanly.

---

## Companion Guardrail: Sweeping Orphaned EBS Volumes in `chinit`

When you run a fleet where `backup-0` scales `0 ↔ 1` every night and Spot writers/readers rotate across mixed Graviton `*gd` instance pools, you have to watch out for the classic AWS storage leak we first encountered in [The Cost Levers of Self-Managed ClickHouse](/blog/clickhouse-aws-cost-engineering/): **orphaned `available` EBS volumes**.

If an instance terminates while an EBS volume is detached, or if an operator tests a volume replacement without `DeleteOnTermination = true`, AWS quietly leaves the unattached `gp3` volume in the `available` state—billing `$0.08/GB-month` plus provisioned IOPS/throughput forever.

Rather than relying on manual console cleanups, we built a **Tag-Scoped Orphan EBS Reconciler** directly into `chinit`'s periodic maintenance loop on `writer-0`:

1. **Query candidate orphans:** Lists EC2 volumes in the region carrying the cluster's tags (`tag:Cluster = <cluster-name>`, `tag:ManagedBy = chinit`) whose state is `available` (unattached to any EC2 instance).
2. **Enforce a grace period & active-lease cross-check:** Never touches a volume that became `available` within the last `orphan_volume_grace_minutes` (default `30m`), and cross-checks the DynamoDB lease table to confirm no booting node is currently claiming that ordinal.
3. **Reap and emit metrics:** Deletes confirmed orphan volumes and increments an OpenTelemetry counter (`chinit_orphan_volumes_deleted_total`) so the leak can never silently grow back to `$1,700/month`.

---

## When Not to Use a Sleeping Backup Replica

- **Sub-hour Recovery Point Objective (`RPO < 1 hour`) requirements:** A nightly sleeping replica gives you a 24-hour (or 6-hour, if scheduled `0 */6 * * *`) point-in-time recovery window outside the CAS pool. If compliance requires continuous 15-minute RPO backups, keep `backup-0` running `24/7` (`on_demand = false`) or run dual-cluster ingestion.
- **Small non-CAS clusters (`< 1 TB` total data):** If your cluster is a 3-node non-CAS `ReplicatedMergeTree` deployment where each replica already owns an independent S3 prefix in a versioned bucket, running `clickhouse-backup` directly on a low-utilization reader at 2:00 a.m. is simpler than managing a separate `backup` ASG.
