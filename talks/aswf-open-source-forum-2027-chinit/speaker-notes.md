# Speaker Notes & Sessionize CFP Package — ASWF Open Source Forum 2027 (Talk A: `chinit`)

- **Event:** [Academy Software Foundation (ASWF) Open Source Forum 2027](https://events.linuxfoundation.org/aswf-open-source-forum/) (Linux Foundation)
- **Date & Location:** Thursday, February 18, 2027 · Los Angeles, CA (In-Person; recorded and published on Linux Foundation / ASWF YouTube)
- **CFP Portal:** [https://sessionize.com/open-source-forum-2027/](https://sessionize.com/open-source-forum-2027/)
- **CFP Close Date:** Sunday, December 6, 2026 at 11:59 PM PST
- **Slides Due Date:** Tuesday, February 16, 2027
- **Event Theme:** *"New Technologies Impacting Studios"*
- **Recommended Sessionize Track:** *New Pipeline Tools and Technologies*
- **Recommended Session Format:** **Session Presentation (20 minutes)** *(also includes a 10-minute Lightning Talk cut below)*

---

## 1. Ready-to-Paste Sessionize CFP Fields (Tailored for ASWF Program Committee)

### Session Title (Option 1 — Studio & Cloud Pipeline Framing — Recommended for ASWF)
> **Replacing 3,600 Lines of Cloud-Init Bash with One Go Binary: Petabyte-Scale Pipeline Telemetry on Ephemeral Cloud VMs with Open-Source `chinit` and Content-Addressed S3**

### Session Title (Option 2 — Short / Punchy)
> **Self-Healing 100 TB/Day Pipeline Telemetry on Spot VMs Without the Kubernetes Tax: Open-Source `chinit` and Content-Addressed ClickHouse**

### Session Abstract (20-Minute Session Presentation — Copy-Paste into Sessionize)
> Modern digital production, cloud rendering (OpenCue / Deadline), OpenUSD asset compilation, and AI/ML pipelines generate 30–100+ TB/day of high-cardinality logs and OpenTelemetry traces. However, studio platform teams face a painful infrastructure trade-off: commercial SaaS observability ($1–$3/GB) forces teams to drop worker debug telemetry, full Kubernetes clusters impose a 10–15% node memory tax and awkward local-NVMe pinning rules, and bootstrapping stateful ClickHouse clusters on raw cloud Spot VMs with traditional `cloud-init` Bash scripts breaks down under real hardware failure modes—including Graviton Nitro NVMe device enumeration swaps, 125 MB/s EBS `iowait` walls, 16.8M-request S3Queue API storms, and Spot replacement race conditions.
>
> In this technical session, we share how we evolved a 30–100 TB/day self-managed ClickHouse + OpenTelemetry telemetry fleet across three architectural generations—adopting Altinity Antalya's Content-Addressed Storage (CAS) to reduce cold-tier S3 replication from R× to 1× ($0.0015–$0.0028/GB, verified in an 81.86 TB/day Spot chaos test and a 12-hour 30.4 TB/day soak)—and why we open-sourced `chinit` (`github.com/stackgenhq/chinit`, Apache-2.0). We demonstrate how `chinit` embeds `Altinity/clickhouse-operator`'s Go configuration engine (`pkg/chop`, upstream PR #2160/#2161) into a single static binary that handles DynamoDB/Azure Table ordinal lease claiming, hardware-model disk classification, RAID-0 NVMe cache sizing, sleeping backup replica wakeups, and <0.6s Spot termination draining—and boot a 3-node cluster locally in 60 seconds via Docker Compose.

### Lightning Talk Abstract (10-Minute Cut — If Submitting Both 20-Min and 10-Min Options)
> Cloud render and production pipelines emit tens of terabytes of logs and OpenTelemetry spans daily, but bootstrapping stateful ClickHouse clusters on ephemeral Spot VMs with `cloud-init` Bash scripts fails under Graviton NVMe device enumeration swaps and Spot churn. In this 10-minute lightning talk, we introduce `chinit` (`github.com/stackgenhq/chinit`, Apache-2.0)—a single static Go binary that embeds `Altinity/clickhouse-operator`'s config generator (`PR #2160`) to run self-healing ClickHouse + Content-Addressed S3 (`1×` cold storage at $0.0015–$0.0028/GB) directly on cloud VMs without a Kubernetes control plane.

---

## 2. Answers to the 3 Linux Foundation CFP Guide Questions (Paste into Sessionize "Notes to Organizers")

The [ASWF Open Source Forum CFP Guide](https://events.linuxfoundation.org/aswf-open-source-forum/program/cfp/) explicitly asks submitters to address three questions and confirm zero sales pitch:

1. **What are you hoping to get from your presentation?**
   > We want to share hard-won systems engineering lessons from operating 30–100 TB/day OpenTelemetry and ClickHouse telemetry fleets on ephemeral Spot VMs, gather feedback from studio infrastructure and pipeline leads running high-volume hybrid/cloud compute fleets, and invite community contributions (such as GCP and bare-metal provider adapters) to our Apache-2.0 open-source bootstrapper `stackgenhq/chinit`.
2. **What do you expect the audience to gain from your presentation?**
   > Studio CTOs, pipeline infrastructure leads, and SREs will leave with:
   > - A concrete, reproducible blueprint for ingesting and retaining 30–100 TB/day of OpenTelemetry pipeline traces and render logs at **$0.0015/GB (7-day)** to **$0.0028/GB (33-day)** using 100% open-source software.
   > - Five battle-tested fixes for cloud VM failure modes: (1) preventing kernel `/dev/nvme*` enumeration swaps from formatting metadata disks on reboot, (2) replacing `R×` per-replica S3 copies with `1×` Content-Addressed S3 (`XXH3-128`) and 2.4-second zero-byte `CA_RELINK_COOKIE` attachments, (3) eliminating 65%+ EBS `%iowait` compaction stalls using bundled local NVMe SSDs, (4) healing `Code: 342 METADATA_MISMATCH` across rolling machine-image upgrades, and (5) avoiding AWS S3 Standard-IA's 30-day minimum storage early-deletion penalty.
   > - A 3-command local Docker Compose harness (`github.com/stackgenhq/chinit/tree/main/deploy/compose`) they can run on their laptops in 60 seconds.
3. **How will your presentation help better the ecosystem?**
   > First, it demonstrates how open-source projects can **share core engines across deployment paradigms** rather than fragmenting: through our upstream contributions to `Altinity/clickhouse-operator` (`PR #2160` and `#2161`), `chinit` reuses the Kubernetes operator's Go configuration and schema packages directly on plain cloud VMs. Second, we share four upstream C++ storage-engine improvements (`Altinity/ClickHouse#2916–#2920`) and three upstream `S3Queue` scheduler patches (`ClickHouse/ClickHouse#131832–#131835`) discovered during our day-scale soak tests. This talk is 100% open-source engineering (Apache-2.0) with zero commercial pitch.

---

## 3. Block Timing Breakdown (20-Minute Session Presentation vs. 10-Minute Lightning Cut)

| Slide(s) | Section / Topic | 20-Min Session Timing | 10-Min Lightning Cut |
| :---: | :--- | :---: | :---: |
| **1–2** | Title & The 30–100 TB/Day Studio Pipeline Telemetry Dilemma | `01:35` | `01:00` (Keep) |
| **3–4** | Why 3,600 Lines of `cloud-init` Bash Fails as a State Machine | `01:40` | `01:00` (Slide 3 only) |
| **5–6** | `chinit` Architecture & Reusing `clickhouse-operator` (`pkg/chop`) in Go | `01:45` | `01:30` (Keep) |
| **7–8** | Problem 1: Cattle Spot VMs vs. Named Replicas (DynamoDB/Table Leases) | `01:45` | `01:15` (Slide 7 only) |
| **9–10** | Problem 2: The Graviton NVMe Enumeration Trap & Hardware Classifier | `01:35` | `00:45` (Slide 9 only) |
| **11–13** | Problem 3: `R×` to `1×` S3 Cold Storage (CAS) & 100 TB/Day Spot Data Flow | `02:55` | `01:45` (Slides 11 & 13) |
| **14–15** | Live Chaos Validation: 81.86 TB/Day Across 6 AWS Spot Reclaims (`0` Data Loss) | `01:40` | `01:00` (Slide 14 only) |
| **16–17** | 12-Hour 30.4 TB/Day Soak ($0.0029/GB) & Upstream C++ CAS Fixes | `01:55` | *Skip in 10m cut* |
| **18–19** | Sleeping Backup Replicas (`chinit backup-wake`) | `01:25` | *Skip in 10m cut* |
| **20** | Verified 100 TB/Day Cost Scorecard ($0.0015/GB – $0.0028/GB) *(Screenshot Slide)* | `01:00` | `00:50` (Keep) |
| **21** | Honest Trade-Offs: `chinit` (VMs) vs. `clickhouse-operator` (K8s) | `00:50` | *Skip in 10m cut* |
| **22–23** | 60-Second Local Docker Compose Demo & 5 Monday Takeaways | `01:25` | `00:55` (Keep) |
| **Total** | **Spoken Presentation + Buffer** | **`19:30` (+ 30s buffer)** | **`10:00`** |

---

## 4. Q&A Crib Sheet for Studio CTOs & Pipeline Architects

| Likely Question from ASWF Audience | Crisp, Evidence-Backed Answer |
| :--- | :--- |
| **"How does this integrate with OpenCue, Deadline, or OpenUSD pipeline workers?"** | Workers emit standard OpenTelemetry (`OTLP`) logs/spans to `otel-collector`, which batches compressed NDJSON/Parquet into an S3 staging bucket consumed by ClickHouse `S3Queue`—decoupling bursty 50,000-node render spikes from database write locks. |
| **"What happens when AWS reclaims a Spot writer mid-ingest?"** | `writer-0` stays pinned On-Demand (`on_demand_base_capacity = 1`) as the cluster anchor. When Spot `writer-1..9` gets a 2-minute EC2 termination notice, `chinit drain-shutdown` flips `:8123/replicas_status` unhealthy so the NLB drains in 30s, pauses `S3Queue` claims, and exits cleanly in `<0.6s`. Committed hot parts are already replicated to peers over intra-AZ `:9010`. |
| **"What if we run on-prem render nodes alongside AWS or Azure?"** | `chinit`'s cloud capabilities sit behind a narrow Go `Provider` interface (`Metadata`, `Secrets`, `BundleFetcher`, `LeaseStore`, `DNS`, `DiskAutoscale`). Today `AWS`, `Azure`, and `Docker Compose` ship built-in; adding an on-prem bare-metal or GCP provider is a single Go package implementing that interface. |

---

## 5. Tailored CFP Variants for Other Open Conferences Mapped to Talk A (`#9 PlanetNix`, `#11 DevOpsDays`, `#14 PG DATA`, `#19 Percona Live`)

### Variant B — Open-Source Database & Storage Track (`#19 Percona Live Bay Area 2027` — Mountain View, CA, closes Mar 5, 2027)
- **CFP Link:** [https://sessionize.com/percona-live-BayArea-2027/](https://sessionize.com/percona-live-BayArea-2027/)
- **Title:** *Operating a 30–100 TB/Day ClickHouse Fleet on Cloud VMs with Open-Source `chinit` and Content-Addressed S3 ($0.0015/GB)*
- **Abstract (Copy-Paste):**
  > Running stateful ClickHouse clusters on raw cloud VMs (AWS EC2 Spot/On-Demand and Azure VM Scale Sets) gives you direct NVMe cache throughput (`1.8 GB/s` vs `131 MB/s` gp3), Spot instance economics, and 100% of host RAM without Kubernetes control-plane overhead. However, bootstrapping and healing VM-based ClickHouse fleets with traditional `cloud-init` Bash scripts breaks down under real production failure modes: Graviton Nitro NVMe device enumeration swaps, 65%+ EBS `%iowait` compaction stalls, 16.8M-request `S3Queue` PUT storms, `Code: 342 METADATA_MISMATCH` across rolling AMI upgrades, and Spot replacement race conditions.
  >
  > In this session, we share how we evolved a 30–100 TB/day self-managed ClickHouse fleet across three architectural generations—adopting Altinity Antalya's Content-Addressed Storage (CAS) to reduce cold-tier S3 replication from R× to 1× ($0.0015–$0.0028/GB, verified in an 81.86 TB/day Spot chaos test and a 12-hour 30.4 TB/day soak across 5.97B rows)—and why we open-sourced `chinit` (`github.com/stackgenhq/chinit`, Apache-2.0). We walk through how `chinit` embeds `Altinity/clickhouse-operator`'s `pkg/chop` engine (`PR #2160/#2161`), plus four upstream C++ CAS improvements (`Altinity/ClickHouse#2916–#2920`) and three `S3Queue` patches (`ClickHouse/ClickHouse#131832–#131835`).

### Variant C — PostgreSQL & Data Engineering Track (`#14 PG DATA 2027` Chicago & `Day of Data Richmond` — closes Jan 11 / 15, 2027)
- **CFP Link:** [https://sessionize.com/pg-data-2027/](https://sessionize.com/pg-data-2027/)
- **Title:** *ClickHouse for Postgres Engineers: From B-Trees and WAL to MergeTree Parts, Content-Addressed S3, and Declarative VM Bootstrapping with `chinit`*
- **Abstract (Copy-Paste):**
  > Every PostgreSQL DBA and data architect eventually hits the telemetry wall: an append-heavy event or log table crosses 10+ TB/day, B-Tree index maintenance and WAL amplification saturate EBS IOPS, and `VACUUM` falls behind. Moving that workload to ClickHouse requires trading the familiar Postgres mental model (row pages, MVCC, WAL streaming replication) for an entirely different storage physics: immutable columnar `MergeTree` parts, sparse 8,192-row primary-key granules, ClickHouse Keeper coordination, and object-tiered storage.
  >
  > Designed specifically for PostgreSQL engineers, this talk translates ClickHouse's storage engine from first principles and walks through how we operate a 30–100 TB/day ClickHouse offload cluster on AWS Spot VMs at $0.0015–$0.0028/GB. We compare Postgres WAL replication against ClickHouse `ReplicatedMergeTree` and Content-Addressed S3 (`1×` cold storage with zero-byte `CA_RELINK_COOKIE` attachments), show how our Apache-2.0 Go bootstrapper `stackgenhq/chinit` replaces 3,600 lines of `cloud-init` Bash with deterministic hardware-model NVMe classification and DynamoDB ordinal leases, and boot a 3-node cluster locally in 60 seconds.

### Variant D — Declarative Linux Infrastructure & Reproducible Systems Track (`#9 PlanetNix 2027` at SCaLE, Pasadena, CA — closes Dec 23, 2026; `#11 DevOpsDays 2027` — closes Jan 1, 2027)
- **CFP Links:** [https://sessionize.com/planet-nix-2027/](https://sessionize.com/planet-nix-2027/) · [https://devopsdays.org/events/2027-raleigh/propose/](https://devopsdays.org/events/2027-raleigh/propose/)
- **Title:** *Bash Is a Fine Shell and a Poor State Machine: Declarative Single-Binary Node Bootstrapping for Stateful Fleets with `chinit`*
- **Abstract (Copy-Paste):**
  > Every self-managed infrastructure fleet has one: the 3,600-line `cloud-init` Bash boot script templated by Terraform/OpenTofu, duplicated across node roles, untestable without launching a cloud VM, and read by no one until it fails at 3 AM when the Linux kernel enumerates an ephemeral Graviton NVMe drive (`/dev/nvme0n1`) ahead of a persistent EBS volume.
  >
  > This talk shares the systems design story of replacing 3,600 lines of templated Bash with `chinit` (`github.com/stackgenhq/chinit`, Apache-2.0)—a single static Go binary that treats stateful node bootstrap as a declarative YAML role spec, a checksum-gated config bundle (`SHA-256`), a 24-step typed retry engine, and an idempotent `state.json` crash-recovery contract. We show how decoupling configuration rendering libraries (`Altinity/clickhouse-operator#2160`) into a standalone binary lets ephemeral Spot VMs converge reproducibly in 2–3 minutes and self-heal at 30–100 TB/day scale.
