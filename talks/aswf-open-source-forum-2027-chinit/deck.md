---
marp: true
theme: production-notes
title: "Replacing 3,600 Lines of Cloud-Init Bash with One Go Binary"
description: "Petabyte-Scale Pipeline & Render Telemetry on Ephemeral Cloud VMs with Open-Source chinit and Content-Addressed S3 — ASWF Open Source Forum 2027"
size: 16:9
paginate: true
footer: 'ASWF Open Source Forum 2027 · Sabith K Soopy · github.com/stackgenhq/chinit (Apache-2.0)'
---

<!-- _class: title-slide -->

# Replacing 3,600 Lines of Cloud-Init Bash with One Go Binary

## Petabyte-Scale Pipeline & Render Telemetry on Ephemeral Cloud VMs with Open-Source `chinit` and Content-Addressed S3

Sabith K Soopy · Founding Principal Engineer, StackGen  
Academy Software Foundation (ASWF) Open Source Forum · Feb 18, 2027 · Los Angeles, CA

<!-- SPEAKER 0:40 — Welcome ASWF leaders; 100% Apache-2.0 open source: stackgenhq/chinit + Altinity/clickhouse-operator + ClickHouse CAS -->

---

## The Studio & Cloud Pipeline Telemetry Dilemma

Modern cloud-burst pipelines (OpenCue / render farms, OpenUSD compilation, AI/ML workloads) emit **30–100+ TB/day** of logs & OpenTelemetry spans:

- **SaaS observability ($1–$3/GB):** Forces teams to drop 90% of worker/frame debug telemetry
- **Plain Spot VMs + `cloud-init` Bash:** Simple on Day 1; breaks at 2 AM when a Spot node vanishes and leaves orphaned Keeper replicas & wedged queries
- **Full Kubernetes (`clickhouse-operator`):** Great controller brain, but taxes **10–15% of VM RAM** and fights disposable local NVMe drives & mixed Spot pools

Can we keep the **operator's brain** without the **Kubernetes tax**?

<!-- SPEAKER 0:55 — Frame around studio/cloud compute pipelines: massive burst telemetry, Spot economics, local NVMe scratch -->

---

## Why 3,600 Lines of `cloud-init` Bash Fails at Scale

Bootstrapping a stateful ClickHouse node is **24 ordered state-machine steps** — not a shell script:

- **IaC string interpolation:** ~40 Terraform variables templated into 3 drifting scripts (`writer`, `reader`, `keeper`)
- **Hardware enumeration roulette:** AWS Nitro / Graviton enumerates disposable **474 GB NVMe** (`/dev/nvme0n1`) *ahead* of persistent **64 GB EBS** (`/dev/nvme1n1`)
- **Folkloric retries & zero state:** Crashing at Step 14 of 24 leaves a half-configured node that cannot resume cleanly
- **Untestable without launching a VM:** Every fleet rollout is a live experiment

<!-- SPEAKER 0:50 — Bash is a fine shell and a poor state machine -->

---

![w:920](../../assets/images/diagrams/clickhouse/chinit-one-binary-node-bootstrap.svg)

<!-- SPEAKER 0:50 — Walk left-to-right: 3,600 lines of templated bash across 3 roles replaced by one declarative Go binary -->

---

## Meet `chinit` (`github.com/stackgenhq/chinit`, Apache-2.0)

A single static Go binary that turns a fresh AWS EC2 or Azure VM into a self-healing ClickHouse + OpenTelemetry cluster member in **2–3 minutes**:

| Layer | How `chinit` solves it |
|-------|------------------------|
| **Declarative Role Spec** | Small YAML (`role`, `identity_mode`, disk labels, secret *names*) |
| **Operator Brain In-Process** | Embeds `Altinity/clickhouse-operator` (`pkg/chop`) XML & schema engine directly in Go (upstream **PR #2160 / #2161**) |
| **24-Step Typed Retry Engine** | Named retry policies (`fast`, `patient`, `one-shot`, `lease-sweep`) + SHA-256 `state.json` crash recovery |
| **Systemd Self-Healing Timers** | `chinit lease-renew`, `autoscale-disk`, `backup-wake`, `drain-shutdown` |

<!-- SPEAKER 1:00 — Highlight upstream collaboration with Altinity/clickhouse-operator (#2160/#2161) — no reinventing XML with sed -->

---

![w:900](../../assets/images/diagrams/clickhouse/announcing-chinit-vms-vs-operator.svg)

<!-- SPEAKER 0:45 — Visual comparison: K8s operator control loop vs chinit running the same pkg/chop libraries on the VM -->

---

## Problem 1: Cattle VMs vs. Named ClickHouse Replicas

Auto Scaling Groups launch nameless cattle (`ip-10-0-1-147`).  
ClickHouse Keeper expects deterministic teammates (`writer-0`, `reader-2`).

**The Numbered-Badge Lease Protocol (`chinit lease`):**

1. **Boot Claim (`chinit boot`):** Conditional write to DynamoDB / Azure Table claims lowest free ordinal (`reader-2`) + binds deterministic server UUID
2. **Heartbeat & Peer Sync (`every 5m`):** Refreshes lease TTL, `/etc/hosts`, Private Route53/DNS, and ClickHouse `remote_servers` roster
3. **2-Minute Spot Drain (`chinit drain-shutdown`):** Fails `:8123/replicas_status`, stops queues, drops replica via surviving peer, releases badge in **< 0.6s**

<!-- SPEAKER 1:00 — Explain how ephemeral Spot VMs become stable ordinal replicas without a Kubernetes StatefulSet -->

---

![w:920](../../assets/images/diagrams/clickhouse/chinit-lease-identity-ephemeral-fleet.svg)

<!-- SPEAKER 0:45 — Walk the lease claim -> 5m renew -> graceful drain or 15m TTL expiry reaper -->

---

## Problem 2: The Graviton NVMe Boot-Disk Guard

On `*gd` Graviton VMs (`m8gd`, `r8gd`, `c8gd`), the kernel assigns `/dev/nvme0n1` to whichever controller responds first on the PCIe bus:

<div class="columns">

<div>

### Naive Bash / `lsblk` script

- Picks largest unmounted disk or hardcoded `/dev/nvme1n1`
- Formats **ephemeral NVMe** for table metadata or wipes root volume
- Stop/start or Spot replace = **total catalog loss**

</div>

<div>

### `chinit` Hardware Classifier

- Inspects NVMe model string (`Amazon EC2 NVMe Instance Storage` vs `EBS`)
- Pins table catalog & Keeper Raft logs strictly to **persistent EBS**
- Auto-stripes local NVMe drives (`RAID-0`) and sizes S3 cache to **90%**

</div>

</div>

<!-- SPEAKER 0:55 — Real production war story: why hardware model inspection beats device path guessing -->

---

![w:900](../../assets/images/diagrams/clickhouse/graviton-nvme-boot-disk-guard.svg)

<!-- SPEAKER 0:40 — Diagram showing hardware model classification and 90% auto-sized cache ceiling -->

---

## Problem 3: R× Cold Storage Multiplication in Object Storage

At **30–100 TB/day** (`3.04 PB/month` raw → `6.58 TB/day` at `15.2×` ZSTD):

| Architecture Generation | Cold S3 Copies | 33-Day S3 Cold Cost (10 Replicas) | Why It Hurts |
|-------------------------|----------------|-----------------------------------|--------------|
| **Gen 1: Standard S3 Tiered** | `R×` (`10×`) | **$49,934 / mo** | Every replica uploads its own duplicate copy to S3 |
| **Gen 2: Zero-Copy Replication** | `1×` (Deprecated) | Unstable at scale | ZooKeeper/Keeper metadata storms & orphaned S3 blobs |
| **Gen 3: Content-Addressed Storage (CAS)** | **`1×` (`XXH3-128`)** | **$4,993 / mo** | Deduped `XXH3-128` blobs + zero-byte `CA_RELINK_COOKIE` |

Saving **$44,941/month (~$539k/year)** on cold storage alone.

<!-- SPEAKER 1:05 — Explain the 3 generations of ClickHouse S3 storage and why Altinity Antalya CAS changes the math -->

---

![w:920](../../assets/images/diagrams/clickhouse/fleet-evolution-non-cas-to-cas.svg)

<!-- SPEAKER 0:45 — Three-generation evolution diagram: Non-CAS R× -> CAS 1× with Spot NVMe readers -->

---

## Inside the 100 TB/Day Spot + NVMe + CAS Data Flow

Four coupled roles running simultaneously across the fleet:

1. **Writers (`1×` On-Demand `writer-0` + `9×` `*gd` Spot `writer-1..9`):**
   - Hot inserts & `~1 GiB` wide-part ZSTD merges run on **local NVMe (`2–4× gp3`)**, eliminating `>65% %iowait` stalls
2. **Keeper Quorum (`3×` On-Demand):** Dedicated Raft metadata & `S3Queue` claim coordination
3. **Shared `1×` S3 CAS Cold Pool:** Parts age off hot NVMe (`TTL +1d`) via free VPC S3 Gateway Endpoint (`$0.00/GB`)
4. **Readers (`6×` 100% `*gd` Spot):** Zero-byte `CA_RELINK_COOKIE` attach in **2.4s** + lazy SLRU read cache on **1.8 GB/s local NVMe** (`13×` faster than `gp3`)

<!-- SPEAKER 1:05 — Walk through why writer-0 is On-Demand (backup-wake coordinator) while writer-1..9 and all readers are 100% Spot -->

---

## Live Chaos Benchmark: 81.86 TB/Day Across 100% Spot Reclaims

We fired an **81.86 TB/day (`466,820 rec/s`)** `S3Queue` burst through an active AWS Spot capacity squeeze (`15` Spot launches, `6` real Spot reclaims in 100 minutes):

- **Zero data loss:** All `6/6` surviving & replacement replicas converged to **334,739,767 exact rows** (`15.57×` ZSTD)
- **49-second backlog drain:** Staging queue drained to `0` objects 49s after burst end (`$0.0662` total S3 API cost)
- **Zero cold-reader blackholes:** `:8123/replicas_status` held fresh Spot replacements off the NLB during `128s` boot + `79s` hot backfill until `lag = 0s`
- **46% live compute drop:** Hourly run-rate dropped from `$3.26/hr` to `$1.75/hr`

<!-- SPEAKER 0:55 — Hard telemetry from live chaos test, not spreadsheet projections -->

---

![w:920](../../assets/images/diagrams/clickhouse/cas-spot-nvme-80tb-20261119.svg)

<!-- SPEAKER 0:45 — Point out the 334,739,767 exact row convergence across 6 Spot reclaims -->

---

## What a 12-Hour 30.4 TB/Day Soak ($0.0029/GB) Exposed

A 10-minute benchmark hides what breaks at **Hour 9** (`5.97 billion rows`, `11.8 TB` raw NDJSON ingested at **$33.90 total cluster cost = $0.0029/GB**):

| Hour-9 Blind Spot | Root Cause | Fix in `chinit` & Upstream ClickHouse C++ |
|-------------------|------------|-------------------------------------------|
| **False monitor abort on scale-out** | Fresh joiner reports `is_readonly=1` for 30–90s during table attach | Exempt nodes in fresh-joiner window (`uptime < 360s`) |
| **`Code: 342 METADATA_MISMATCH`** | Rolling AMI changed table `TTL` vs Keeper metadata | `chinit` runs idempotent `ALTER TABLE ... MODIFY TTL` convergence before `S3Queue` start |
| **Idle CAS S3 request churn** | `CasGcScheduler` pulsed `gc/hb` every 15s & forced empty folds on tick 9 | Upstream C++ short-circuit (`Altinity/ClickHouse#2916–#2920`) |
| **S3 Suspended Versioning `Code: 48`** | `DeleteObject` returns `x-amz-delete-marker: true` on `Suspended` buckets | `cas_allow_versioning_suspended` in C++ storage backend (`#2918`) |

<!-- SPEAKER 1:10 — Highlight how operational soak testing fed directly back into 4 upstream C++ PRs and 3 ClickHouse S3Queue PRs -->

---

![w:920](../../assets/images/diagrams/clickhouse/cas-cpp-gc-idle-short-circuit-soak.svg)

<!-- SPEAKER 0:45 — Walk the C++ CasGcScheduler idle short-circuit and fenced ASG mount slot auto-pruning -->

---

## Sleeping Backup Replicas (`chinit backup-wake`)

Why pay 24/7 compute for a backup replica that works for 18 minutes a night?

- **`backup-0` stays stopped (`$0/hr` compute)** for 23.7 hours/day
- At `02:00 UTC`, On-Demand `writer-0` triggers **`chinit backup-wake`**:
  1. Starts `backup-0` via cloud API
  2. `backup-0` boots, zero-byte relinks `1×` CAS cold parts, syncs hot deltas over `:9010`
  3. Runs `clickhouse-backup` to an isolated, Object-Locked S3 vault
  4. Emits OpenTelemetry completion span & **self-stops**

Cuts backup replica compute cost by **>95%** while maintaining air-gapped recovery.

<!-- SPEAKER 0:50 — Another concrete benefit of VM-level lifecycle control in chinit -->

---

![w:900](../../assets/images/diagrams/clickhouse/sleeping-backup-replica-chinit-lifecycle.svg)

<!-- SPEAKER 0:35 — Visual flow of writer-0 waking backup-0 at 02:00 UTC and backup-0 self-stopping -->

---

## Verified 100 TB/Day Cost Scorecard ($0.0015 – $0.0028/GB)

Measured in `us-west-2` at `15.2×` ZSTD compression (`3,040,000 GB/month` raw):

| Component (`100 TB/day` Fleet) | 7-Day Retention | 33-Day Retention | Key Architectural Lever |
|--------------------------------|-----------------|------------------|-------------------------|
| **Writers (`1×` OD + `9×` `*gd` Spot)** | `$2,290 / mo` | `$2,290 / mo` | Local NVMe hot disk (`$0` hot EBS) |
| **Readers (`6×` `*gd` 100% Spot)** | `$330 / mo` | `$330 / mo` | `1.8 GB/s` local NVMe `cas_cache` |
| **Keepers (`3×` OD) + Metadata EBS** | `$295 / mo` | `$295 / mo` | Small `64–128 GB gp3` catalog disks |
| **Shared `1×` S3 CAS Cold Pool** | `$1,059 / mo` | `$4,993 / mo` | S3 Standard (avoids 30d IA early-delete fee!) |
| **S3 API PUTs + NLB + DynamoDB** | `$730 / mo` | `$730 / mo` | `~1 GiB` wide parts + free S3 Gateway Endpoint |
| **Total All-In Cluster Cost** | **$4,704 / mo** | **$8,638 / mo** | **$0.0015/GB (7d)** · **$0.0028/GB (33d)** |

<!-- SPEAKER 1:00 — Hold for screenshot: $0.0015/GB at 7d and $0.0028/GB at 33d all-in -->

---

## Honest Trade-Offs: When to Use `chinit` vs. `clickhouse-operator`

No open-source tool wins everywhere. Choose based on workload shape:

| Workload / Constraint | `clickhouse-operator` (K8s) | `chinit` (Cloud VMs) | Winner |
|-----------------------|-----------------------------|----------------------|--------|
| **Bin-packing 25 small DBs (`<200 GB`)** | Packs pods on shared nodes | 1 VM per role (overkill) | **`clickhouse-operator`** |
| **Multi-shard write matrix (8–16 shards)** | Native CRD shard × replica | Single-shard S3/CAS scale-out | **`clickhouse-operator`** |
| **30–100+ TB/day Spot + Local NVMe** | Requires `hostPath`/node pinning | **Auto-detected RAID-0 NVMe + Spot ASG** | **`chinit`** |
| **100% VM RAM + Zero K8s Control Plane** | 10–15% K8s node memory tax | **~100% RAM to ClickHouse; no EKS/AKS** | **`chinit`** |
| **XML & Schema Generation Engine** | Altinity `pkg/chop` | **Same `pkg/chop` compiled in (`#2160`)** | **Tie (Shared Code!)** |

<!-- SPEAKER 0:50 — ASWF CFP rule: zero vendor pitch, 100% honest open-source engineering comparison -->

---

## Try It Locally in 60 Seconds (No Cloud Account Required)

`chinit` includes a `-cloud compose` provider running a 3-node ClickHouse + Keeper + OpenTelemetry Collector stack on your laptop:

```bash
git clone https://github.com/stackgenhq/chinit.git
cd chinit/deploy/compose
docker compose up -d
# Boots keeper-0, writer-0, reader-0 + otel-collector in ~60s
```

**Five Takeaways to Bring Back to Your Studio / Platform Team:**
1. **Retire >500-line `cloud-init` bash scripts** for a typed state machine (`state.json` + SHA-256 bundles)
2. **Reuse operator libraries in-process** (`Altinity/clickhouse-operator` `pkg/chop`) without mandatory K8s
3. **Classify disks by hardware model string**, never kernel `/dev/nvme*` enumeration order
4. **Combine `1×` S3 CAS + zero-byte relinks + Spot NVMe readers** to hit **$0.0015–$0.0028/GB**
5. **Gate load balancers on `:8123/replicas_status`** and exempt fresh joiners (`uptime < 6m`) in health probes

<!-- SPEAKER 0:55 — Give attendees the exact 3-line local reproduction command and 5 Monday takeaways -->

---

<!-- _class: title-slide -->

# Thank You & Open-Source Links

**Open-Source Repository (Apache-2.0):** [github.com/stackgenhq/chinit](https://github.com/stackgenhq/chinit)  
**Documentation & Architecture Guides:** [stackgenhq.github.io/chinit](https://stackgenhq.github.io/chinit/)  
**46-Part Engineering Series & Benchmarks:** [productionnotes.dev](https://productionnotes.dev/)  
**Upstream PRs:** `Altinity/clickhouse-operator#2160–2161` · `Altinity/ClickHouse#2916–2920` · `ClickHouse/ClickHouse#131832–131835`

Sabith K Soopy · [@sks](https://github.com/sks) · Founding Principal Engineer, StackGen

<!-- SPEAKER 0:30 — Thank ASWF & Linux Foundation; invite collaboration and questions -->
