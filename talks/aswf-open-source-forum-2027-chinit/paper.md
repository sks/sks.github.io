# Self-Healing Petabyte-Scale Pipeline Telemetry on Ephemeral Cloud VMs: Decoupling ClickHouse Configuration Management from Kubernetes with `chinit` and Content-Addressed Object Storage

**Author:** Sabith K Soopy (Founding Principal Engineer, StackGen; `@sks`)  
**Venue:** Academy Software Foundation (ASWF) Open Source Forum 2027 (The Linux Foundation), Los Angeles, CA  
**Track:** New Pipeline Tools and Technologies / Cloud & Studio Infrastructure  
**Open-Source Artifacts:** [`github.com/stackgenhq/chinit`](https://github.com/stackgenhq/chinit) (Apache-2.0) · [`stackgenhq.github.io/chinit`](https://stackgenhq.github.io/chinit/) · Upstream PRs: [`Altinity/clickhouse-operator#2160`](https://github.com/Altinity/clickhouse-operator/pull/2160), [`#2161`](https://github.com/Altinity/clickhouse-operator/pull/2161), [`Altinity/ClickHouse#2916–#2920`](https://github.com/Altinity/ClickHouse/pulls), [`ClickHouse/ClickHouse#131832–#131835`](https://github.com/ClickHouse/ClickHouse/pulls)

---

## Abstract

Large-scale digital production, cloud rendering (e.g., OpenCue and AWS Thinkbox Deadline fleets), OpenUSD asset compilation pipelines, and autonomous AI agent runtimes routinely generate $30\text{--}100+\text{ TB/day}$ ($0.9\text{--}3.04\text{ PB/month}$) of high-cardinality structured logs and OpenTelemetry (`OTLP`) spans. At this scale, commercial SaaS observability platforms ($1.00\text{--}3.00\text{ USD/GB}$) are cost-prohibitive, while self-managed deployments of columnar analytical databases such as ClickHouse face an architectural dichotomy. Running ClickHouse inside Kubernetes via `clickhouse-operator` provides mature declarative configuration rendering and schema reconciliation, but imposes a $10\text{--}15\%$ node memory reservation tax, complicates the use of ephemeral host-local Non-Volatile Memory Express (`NVMe`) scratch drives, and constrains mixed Spot/On-Demand instance scaling under Kubernetes `StatefulSet` ordinal rules. Conversely, deploying ClickHouse directly on cloud virtual machines (AWS EC2 Auto Scaling Groups or Azure Virtual Machine Scale Sets) via templated `cloud-init` Bash scripts results in brittle, untestable bootstrap logic that fails under kernel PCIe/NVMe device enumeration races, Spot preemption churn, and rolling schema upgrades.

This paper presents **`chinit`** (`github.com/stackgenhq/chinit`, Apache-2.0), a single-binary Go node lifecycle manager that decouples `Altinity/clickhouse-operator`'s configuration and schema-convergence engine (`pkg/chop`) from the Kubernetes control plane and executes it directly on ephemeral cloud virtual machines. Paired with Content-Addressed Storage (`CAS`) on Amazon S3 (`Altinity Antalya 26.8 LTS`), `chinit` eliminates the $R\times$ cold-storage replication multiplier of standard object-tiered `ReplicatedMergeTree` tables, reducing cold S3 storage to a single shared $1\times$ `XXH3-128` pool with zero-byte replica relinking (`CA_RELINK_COOKIE`). We validate the architecture through (1) an $81.86\text{ TB/day}$ ($466,820\text{ records/sec}$) chaos benchmark across $100\%$ Spot writers and NVMe-cached Spot readers surviving $6$ live AWS Spot reclaims with zero data loss across $334,739,767$ rows, and (2) a $12\text{-hour}$ ($9\text{h }26\text{m}$ ingest + $1\text{h}$ drain) $30.4\text{ TB/day}$ continuous soak ($5.97\times 10^9$ rows, $11.8\text{ TB}$ raw NDJSON) achieving a verified bottom-up unit cost of **$0.0029\text{ USD/GB}$** (and **$0.0015\text{--}0.0028\text{ USD/GB}$** modeled at $100\text{ TB/day}$ across $7\text{--}33\text{ day}$ retention). Finally, we detail four upstream C++ storage-engine improvements contributed back to `Altinity/ClickHouse` to eliminate idle CAS garbage-collection S3 request churn, auto-prune retired ASG mount tombstones, and handle AWS S3 `Suspended` bucket versioning.

---

## 1. Introduction: The High-Volume Pipeline Telemetry Trilemma

Modern compute pipelines—ranging from distributed cloud render farms and virtual production stages to enterprise AI agent platforms—depend on high-resolution telemetry (`OpenTelemetry` traces, structured execution logs, and system metrics) to diagnose worker failures, shader/asset compilation bottlenecks, and distributed retry loops. When daily telemetry volume reaches $V_{\text{raw}} \in [30, 100]\text{ TB/day}$, infrastructure architects encounter three competing constraints:

1. **The SaaS Ingestion Ceiling:** Commercial observability vendors typically bill between $\$0.50$ and $\$3.00\text{ per GB}$ ingested. At $100\text{ TB/day}$ ($3.04\text{ PB/month}$), SaaS telemetry costs exceed $\$1.5\text{M/month}$, forcing platform teams to aggressively drop debug logs or sample traces below the threshold required for root-cause analysis.
2. **The Kubernetes Stateful Tax on Heavy IO Nodes:** ClickHouse achieves $14\text{--}16\times$ ZSTD columnar compression on structured telemetry and supports tiered object storage. On Kubernetes, Altinity's `clickhouse-operator` provides an industry-standard control loop for XML configuration generation and distributed DDL reconciliation. However, when a ClickHouse node consumes an entire cloud VM (e.g., $16\text{--}64\text{ vCPUs}$, $64\text{--}256\text{ GiB RAM}$), running Kubernetes underneath introduces three operational penalties:
   - **Memory Reservation Overhead:** `kubelet` eviction thresholds, CNI plugins, CSI drivers, and monitoring DaemonSets reserve $10\text{--}15\%$ of host RAM ($6\text{--}16\text{ GiB}$ per node) that would otherwise serve ClickHouse's uncompressed mark cache and background `MergeTree` compactions.
   - **Host-Local NVMe Friction:** Cloud instance families with bundled local NVMe SSDs (such as AWS Graviton `m8gd`, `r8gd`, `c8gd` or Azure `Lsv3`) offer multi-GB/s scratch throughput at $\$0$ incremental block-storage cost. Utilizing disposable local NVMe drives alongside persistent network disks (`EBS gp3`) inside Kubernetes `StatefulSet` templates requires custom local-CSI provisioners or `hostPath` node-pinning that breaks pod portability across heterogeneous Spot instance pools.
   - **StatefulSet Spot Scaling Asymmetry:** A Kubernetes `StatefulSet` enforces strict LIFO ordinal scaling (`pod-N` down to `pod-0`), whereas cloud Spot markets reclaim arbitrary instances based on real-time availability-zone capacity pools.
3. **The `cloud-init` Bash State-Machine Failure Mode:** To avoid Kubernetes overhead, many infrastructure teams deploy ClickHouse on plain cloud VMs managed by Terraform/OpenTofu Auto Scaling Groups (`ASGs`) and bootstrap nodes using templated `cloud-init` shell scripts. In our production fleet, this approach grew to approximately $3,600$ lines of Bash duplicated across three roles (`writer`, `reader`, `keeper`). Because Bash lacks typed data structures, composable retry policies, and persistent step state, fleet rollouts repeatedly suffered from silent failure modes at scale.

To resolve this trilemma, we designed and open-sourced **`chinit`** (`github.com/stackgenhq/chinit`, Apache-2.0): a single static Go binary that embeds the configuration and schema libraries of `Altinity/clickhouse-operator` directly on the VM while managing cloud identity leasing, hardware-model disk classification, online volume autoscaling, and Content-Addressed Storage (`CAS`) lifecycle coordination.

---

## 2. Architecture of `chinit`: Bootstrapping as a Typed State Machine

A database node bootstrap sequence is fundamentally a deterministic finite state machine $(\mathcal{S}, s_0, \Sigma, \delta, \mathcal{F})$ comprising 24 ordered steps with explicit failure semantics (`critical` vs. `best-effort`), bounded retry policies, and cryptographic configuration provenance.

### 2.1 Declarative Role Specification and Checksum-Keyed Convergence

Rather than interpolating dozens of infrastructure variables into a shell script template, `chinit` consumes two immutable inputs:
1. **A Role Specification (`role.yaml`):** A concise YAML document declaring the node's role (`writer`, `reader`, `keeper`, or `backup`), identity mode (`lease` or `static`), ordinal ceiling, disk mount labels, secret *reference names* (never plaintext values), and the object-storage URI of the cluster configuration bundle.
2. **A Content-Addressed Configuration Bundle (`bundle.tar.gz` + `SHA-256`):** Stored in S3 or Azure Blob Storage.

As each bootstrap step $s_i \in \{s_1, \dots, s_{24}\}$ completes, `chinit` persists a transition record in `/var/lib/chinit/state.json` keyed by the active bundle digest $H(\text{bundle})$:

$$\text{State}(s_i) = \langle \text{step\_id}, \text{status}, H(\text{bundle}), t_{\text{completed}}, \text{ordinal\_lease} \rangle$$

If a VM encounters a transient cloud API fault at step 14 and `systemd` restarts `chinit boot`, steps $s_1 \dots s_{13}$ whose recorded digest matches $H(\text{bundle})$ are skipped in $<5\text{ ms}$, and execution resumes cleanly at $s_{14}$ using the already-claimed ordinal identity. Conversely, when an operator publishes a new configuration bundle $H(\text{bundle}') \neq H(\text{bundle})$, `chinit` invalidates stale step records and re-converges the node deliberately.

### 2.2 Decoupling `pkg/chop` from Kubernetes (`Altinity/clickhouse-operator#2160` & `#2161`)

A central design principle of `chinit` is avoiding ecosystem fragmentation. Rather than writing a new XML configuration templating engine, we contributed upstream patches to `Altinity/clickhouse-operator` ([PR #2160](https://github.com/Altinity/clickhouse-operator/pull/2160), merged; and stacked [PR #2161](https://github.com/Altinity/clickhouse-operator/pull/2161)) to decouple the operator's configuration rendering machinery (`pkg/chop` and `pkg/model/chi/config`) from the Kubernetes `client-go` controller wiring.

By importing `Altinity/clickhouse-operator` as a pure Go library, `chinit` runs the exact same `0.28.0` ClickHouse XML config generator, `clickhouse-backup` config builder, live server-version detector, and `ClusterSchemer` distributed DDL engine in-process on a raw cloud VM.

### 2.3 Ephemeral VM Identity: The Numbered-Badge Lease Protocol

Cloud Auto Scaling Groups assign ephemeral hostnames (`ip-10-0-1-147`), whereas ClickHouse Keeper tracks replication queues and Content-Addressed Storage mounts by stable replica identifiers (`writer-0..N`, `reader-0..M`). `chinit` reconciles these models via a lock-free conditional lease table in Amazon DynamoDB (`ch-node-claims`) or Azure Table Storage:

1. **Lease Acquisition (`chinit boot`):** On startup, the VM scans slots $k \in [0, N_{\max}-1]$ for its role and executes an atomic conditional write (` attribute_not_exists(instance_id) OR lease_expires_at < :now `) to claim the lowest available ordinal $k^*$. From $k^*$, `chinit` derives a deterministic RFC 4122 v5 Server UUID (`uuid5(cluster_namespace, "writer-" + k*)`), ensuring that when a Spot replacement claims `writer-3` on a brand-new EBS disk, it presents the exact `cas_server_root_id` expected by the shared S3 CAS pool.
2. **Periodic Renewal & Peer Roster Sync (`chinit lease-renew`, every $300\text{s}$):** A recurring systemd timer extends `lease_expires_at = now + 900s`, enumerates active peer leases, atomically updates `/etc/hosts` and Private DNS (`Route53` / Azure Private DNS), and refreshes ClickHouse's `remote_servers.xml` roster.
3. **Graceful Spot Preemption Drain (`chinit drain-shutdown`, $<0.6\text{s}$):** When AWS EC2 issues a 2-minute Spot interruption notice (or an ASG scale-in lifecycle hook fires), `chinit`:
   - Flips the node's local HTTP `:8123/replicas_status` health endpoint to return `HTTP 503`, draining Network Load Balancer (`NLB`) connections within $30\text{s}$.
   - Issues `SYSTEM STOP FETCHES` and `SYSTEM STOP MERGES` and stops `clickhouse-server` cleanly so its Keeper ephemeral session closes immediately.
   - Instructs a surviving peer to execute `SYSTEM DROP REPLICA 'reader-k*'` and deletes the ordinal lease row, returning the slot to the pool in $<600\text{ ms}$.
   - If a host suffers an abrupt kernel panic or hypervisor power loss without executing `drain-shutdown`, its lease expires after $T_{\text{TTL}} = 900\text{s}$, and the ordinal-0 coordinator (`writer-0`) automatically reaps its orphaned DNS record and Keeper queue entries.

### 2.4 Hardware-Model Disk Classification (The Graviton NVMe Boot-Disk Guard)

On AWS Nitro and ARM64 Graviton instances (`m8gd`, `r8gd`, `c8gd`, `i4g`) as well as Azure `Lsv3` VMs, the Linux kernel enumerates NVMe block devices (`/dev/nvme0n1`, `/dev/nvme1n1`, `/dev/nvme2n1`) non-deterministically according to PCIe bus initialization timing. On an `m8gd.xlarge`, a disposable $237\text{ GB}$ local NVMe instance-store SSD frequently enumerates as `/dev/nvme0n1` ahead of a persistent $64\text{ GB}$ EBS `gp3` volume (`/dev/nvme1n1`). Naive boot scripts that select device paths or sort by capacity inadvertently place ClickHouse's `/var/lib/clickhouse` metadata catalog or Keeper Raft logs onto volatile storage.

`chinit` queries `/sys/class/block/nvme*n1/device/model` (and NVMe Identify Controller vendor extensions) prior to formatting:
- Volumes matching persistent network block models (`Amazon Elastic Block Store`) are strictly bound to the metadata catalog and Keeper journal mounts.
- Volumes matching ephemeral instance-store models (`Amazon EC2 NVMe Instance Storage`, `Microsoft NVMe Direct Disk`) are automatically assembled into a `RAID-0` stripe (when multiple local NVMe drives are present), formatted with `ext4 -m 0`, mounted as the hot merge scratch or `cas_cache` volume, and dynamically sized to $90\%$ of usable filesystem capacity in ClickHouse's `storage_configuration.xml`.

---

## 3. Eliminating the $R\times$ Cold Storage Multiplier with Content-Addressed Storage (CAS)

### 3.1 Mathematical Cost Model: Non-CAS vs. CAS Object Storage

Consider a telemetry cluster ingesting raw uncompressed log/span volume $V_{\text{raw}}$ bytes/day across $R$ replicas with columnar ZSTD compression ratio $\gamma$ (empirically measured at $\gamma = 15.2\times$ on production NDJSON/OTLP logs) and retention window $D$ days. The daily net compressed volume generated is:

$$V_{\text{comp}} = \frac{V_{\text{raw}}}{\gamma}$$

In a standard Generation 1 S3-tiered `ReplicatedMergeTree` architecture, each replica $r \in \{1, \dots, R\}$ independently uploads its aged cold parts to a replica-scoped S3 prefix (`s3://bucket/data/{shard}/{replica}/`). At steady state over retention $D$ days, with S3 Standard unit storage price $P_{\text{S3}} = \$0.023/\text{GB-month}$, monthly cold object storage cost scales linearly with replica count $R$:

$$C_{\text{cold}}^{\text{Non-CAS}}(R, D) = R \cdot \left(\frac{V_{\text{raw}}}{\gamma}\right) \cdot D \cdot P_{\text{S3}}$$

For $V_{\text{raw}} = 100\text{ TB/day}$ ($10^5\text{ GB/day}$), $\gamma = 15.2$ ($V_{\text{comp}} = 6,579\text{ GB/day}$), $D = 33\text{ days}$, and $R = 10$ replicas:

$$C_{\text{cold}}^{\text{Non-CAS}}(10, 33) = 10 \times 6,579\text{ GB/day} \times 33\text{ days} \times \$0.023/\text{GB-mo} = \$49,934.61/\text{month}$$

In our Generation 3 architecture utilizing Altinity Antalya's Content-Addressed Storage (`tiered_cas`), parts aging past the hot local-NVMe TTL window ($D_{\text{hot}} = 1\text{ day}$) are content-hashed using `XXH3-128` and written **once** ($1\times$) into a shared, unversioned S3 CAS pool (`s3://bucket/cas/`) with no `{replica}` path segment. Peer replicas do not upload duplicate blobs or download cold bytes during replication; instead, they verify an S3 `HEAD` request and attach the immutable manifest via a zero-byte `CA_RELINK_COOKIE` pointer in $\sim 2.4\text{ seconds}$. Monthly cold S3 storage cost becomes independent of replica count $R$:

$$C_{\text{cold}}^{\text{CAS}}(R, D) = 1 \cdot \left(\frac{V_{\text{raw}}}{\gamma}\right) \cdot (D - D_{\text{hot}}) \cdot P_{\text{S3}}$$

At $D = 33\text{ days}$ ($32\text{ days}$ in cold CAS + $1\text{ day}$ hot):

$$C_{\text{cold}}^{\text{CAS}}(10, 33) \approx \$4,993.46/\text{month} \quad (\text{a } 90.0\% \text{ reduction, saving } \$44,941/\text{month or } \sim\$539,292/\text{year})$$

### 3.2 Avoiding the AWS S3 Standard-IA 30-Day Minimum Duration Trap

A subtle FinOps anti-pattern occurs when operators apply an S3 Lifecycle policy transitioning objects from S3 Standard ($\$0.023/\text{GB-mo}$) to S3 Standard-Infrequent Access (`Standard-IA`, $\$0.0125/\text{GB-mo}$) at day $30$ on a table whose ClickHouse `TTL` drops data at day $31\text{--}33$. Because AWS enforces a **30-day minimum storage duration charge** on every object entering `Standard-IA`, deleting an object $3\text{ days}$ after its day-30 transition incurs $3\text{ days}$ of actual storage plus $27\text{ days}$ of early-deletion penalty—billing a full $30\text{ days}$ of `Standard-IA` on top of the first $30\text{ days}$ of S3 Standard ($\$2,467/\text{mo}$ instead of $\$454/\text{mo}$ for those final 3 days, a $>5\times$ cost increase). Accordingly, for retention windows $D \le 45\text{ days}$, keeping the entire CAS pool in S3 Standard (`lifecycle_days_to_ia = 0`) is strictly cheaper.

### 3.3 Decoupling Hot NVMe Write Buffers from Lazy SLRU Read Caches

A common architectural misconception is that sharing a $1\times$ S3 CAS pool forces every read replica to eagerly pull cold objects onto its local NVMe disk. Under our `tiered_cas` configuration managed by `chinit`:
1. **Writer Hot Path on Local NVMe (`perform_ttl_move_on_insert = false`):** High-rate `S3Queue` inserts commit directly to the writer's bundled `*gd` local NVMe SSD ($\sim 950\text{ GB}$ on $16\text{-vCPU}$ Graviton instances, $2\text{--}4\times$ faster sequential write bandwidth than `gp3` EBS at $\$0$ EBS cost). Background `MergeTree` threads compact hundreds of small parts into $\sim 1\text{ GiB}$ wide ZSTD parts locally before moving them once to S3 CAS, eliminating $>65\%\text{ \%iowait}$ stalls and preventing million-request S3 Tier-1 `PUT` storms.
2. **Reader Lazy SLRU Byte-Range Cache (`1.8 GB/s` Local NVMe):** The $6\times$ Spot read replicas run $100\%$ on `*gd` Graviton NVMe instances (`m8gd.xlarge`, `r8gd.xlarge`, `c8gd.2xlarge`). Direct-IO benchmarks on the reader's local `/dev/nvme2n1` cache volume measured **$1.8\text{ GB/s}$ sequential read** ($287\text{ MB/s}$ write) compared to $131\text{--}149\text{ MB/s}$ on a baseline $64\text{ GB}$ `gp3` EBS volume ($\sim 13\times$ faster and $3.4\times$ larger at $\$0$ EBS cost). When a Spot reader attaches a cold CAS part via `CA_RELINK_COOKIE`, `FilesystemCacheBytes` remains $0\text{ B}$; the local NVMe `cas_cache` acts strictly as a lazy Segmented Least Recently Used (`SLRU`) byte-range cache for the specific $4\text{--}32\text{ MiB}$ column granules scanned by active user or AI agent queries.

---

## 4. Empirical Validation: $81.86\text{ TB/Day}$ Spot Chaos Test and $12\text{-Hour}$ $30.4\text{ TB/Day}$ Soak

### 4.1 Live Chaos Benchmark ($81.86\text{ TB/Day}$ Burst Through Active AWS Spot Preemptions)

To validate resilience under severe Spot market churn, we configured a live cluster with $100\%$ Spot writers (`m8g/m7g/m6g.4xlarge`) and $100\%$ NVMe Spot readers (`m8gd/m7gd.xlarge`, `c8gd.2xlarge`) and injected an **$81.86\text{ TB/day}$ ($466,820\text{ records/sec}$)** `S3Queue` burst ($2,925$ NDJSON files, $571.3\text{ GB}$ raw wire / $625.6\text{ GiB}$ uncompressed columnar) across a $100\text{-minute}$ window experiencing an active single-AZ AWS Spot capacity squeeze ($15$ Spot instance launches and $6$ real EC2 Spot reclaims):

| Benchmark Metric | Measured Outcome | Operational Significance |
|---|---|---|
| **Replica Row Convergence** | **$334,739,767$ exact rows** on all $6/6$ replicas | **$0$ lost or duplicated rows** across $6$ live AWS Spot terminations |
| **Columnar ZSTD Compression** | $744.47\text{ GiB} \rightarrow 47.81\text{ GiB}$ (**$15.57\times$**) | Wide-part ZSTD compression held above $15\times$ under burst load |
| **S3Queue Staging Drain Time** | **$49\text{ seconds}$** after generator completion | Total S3 API request cost for entire burst: **$\$0.0662$** ($0$ `Code: 241` OOMs) |
| **Cold-Reader Query Blackholes** | **$0$ failed client queries** | `HTTP :8123/replicas_status` held fresh Spot readers off NLB during $128\text{s}$ boot + $79\text{s}$ backfill |
| **Live Hourly Compute Run-Rate** | **$\$3.26/\text{hr} \rightarrow \$1.75/\text{hr}$** (**$-46\%$**) | Multi-AZ `*gd` Spot diversification ($18$ pools across $3$ AZs) stabilized Spot availability |

### 4.2 Day-Scale $30.4\text{ TB/Day}$ Soak ($5.97\text{ Billion}$ Rows at $\$0.0029/\text{GB}$)

To uncover multi-hour failure modes invisible to short bursts, we executed a continuous **$30.4\text{ TB/day}$ soak** ($9\text{h }26\text{m}$ continuous ingest + $1\text{h}$ drain, ingesting $11.8\text{ TB}$ raw NDJSON / $5.97\times 10^9$ rows at $175,770\text{ records/sec}$ across $8$ writers and $6$ readers):

| Component / Cost Category | Measured Usage ($9.5\text{h}$ Ingest + Drain) | Spot-Blended Cost | Conservative OD-Heavy Bound |
|---|---|---|---|
| **Writers (`writer-0` OD + `writer-1..7` `*gd` Spot)** | $78\text{ instance-hours}$ (`4xlarge`) | $\$19.80$ | $\$33.50$ |
| **Readers (`6×` `m8gd/r8gd.xlarge` NVMe Spot)** | $24\text{ instance-hours}$ | $\$2.90$ | $\$2.90$ |
| **Keepers (`3×` `t4g.large` On-Demand Raft Quorum)** | $39\text{ instance-hours}$ | $\$2.60$ | $\$2.60$ |
| **EBS Metadata + NLB + S3 Requests + S3 Gateway** | $813\text{ GiB}$ columnar / $1.65\text{ TB}$ CAS | $\$4.70$ | $\$4.70$ |
| **External Load Generator (`c8g.4xlarge` Spot)** | $9.5\text{ instance-hours}$ | $\$3.90$ | $\$5.80$ |
| **Total Soak Cost ($11,800\text{ GB}$ Raw Ingested)** | **$5,970,000,000\text{ rows}$ ($0$ loss)** | **$\$33.90$** | **$\$49.50$** |
| **Measured Unit Cost per Raw Wire Gigabyte** | **$\$2.90\text{ / TB}$** | **$\$0.0029\text{ / GB}$** | **$\$0.0042\text{ / GB}$** |

---

## 5. Multi-Hour Operational Discoveries & Upstream C++ Contributions

The day-scale soak exposed four subtle systems bugs that we resolved in `chinit` and contributed upstream to `Altinity/ClickHouse` (`antalya-26.8` CAS) and `ClickHouse/ClickHouse`:

1. **Fresh-Joiner Health Probe Exemption:** When an ASG scales out a fresh replica, `system.replicas` transiently reports `is_readonly = 1` for $30\text{--}90\text{s}$ while `chinit` attaches the table in Keeper. Health monitors that alert or abort on `is_readonly = 1` without checking `uptime_seconds > 360` and `absolute_delay > uptime_seconds + 300` will false-positive on every scale-out event.
2. **`ALTER`-First TTL Convergence Across Rolling AMI Upgrades (`Code: 342 METADATA_MISMATCH`):** In ClickHouse, `CREATE TABLE IF NOT EXISTS` does not update an existing Keeper table's `TTL` expression; if a new AMI renders a different `TTL` in `bootstrap-ddl.sql` than Keeper's stored metadata, ClickHouse rejects the joining replica with `Code: 342`. `chinit` now inspects Keeper's canonical table definition prior to starting `S3Queue` and executes an idempotent `ALTER TABLE ... MODIFY TTL` convergence step when retention parameters change.
3. **Eliminating Idle CAS Garbage-Collection S3 Request Churn ([`Altinity/ClickHouse#2920`](https://github.com/Altinity/ClickHouse/pull/2920)):** Auditing `CasGcScheduler.cpp` and `CasGc.cpp` revealed that an completely idle CAS cluster continued issuing S3 `GET`/`PUT`/`LIST` calls every minute due to four loops: (a) `CasGcScheduler::heartbeatLoop()` pulsing `gc/hb` every $15\text{s}$ even when `round_in_flight == false`; (b) `computeHeartbeatFloor()` issuing uncached `GET` requests on every `/mount` key despite `LIST` already returning each object's `ETag`; (c) triple-fetching `CasFoldSeal` within a single round; and (d) `shouldDeferRound()` forcing an empty `fold()` every 9th tick (`gc_fold_max_defer_rounds = 8`) even when `changed_shards == 0`. Short-circuiting these four paths drops idle CAS S3 request traffic to near zero.
4. **Auto-Pruning Fenced ASG Mount Tombstones ([`Altinity/ClickHouse#2919`](https://github.com/Altinity/ClickHouse/pull/2919)) & Handling S3 `Suspended` Versioning ([`Altinity/ClickHouse#2918`](https://github.com/Altinity/ClickHouse/pull/2918)):** We added `cas_auto_forget_fenced_empty_after_sec` in `CasServerRoot.cpp` to ETag-safely prune retired ASG ordinal tombstones once all references drain from `CasRefCatalog`, and added `cas_allow_versioning_suspended` so `CasObjectStorageBackend::remove()` tolerates the `"null"`-version `x-amz-delete-marker: true` header returned by AWS S3 buckets whose versioning state was transitioned from `Enabled` to `Suspended` (`Code: 48`).

---

## 6. Reproducibility and Open-Source Availability

`chinit` (`v0.2.18`) is available under the Apache-2.0 license at [`https://github.com/stackgenhq/chinit`](https://github.com/stackgenhq/chinit), complete with AWS EC2 and Azure VMSS Terraform/OpenTofu modules, Packer machine-image templates, and a local Docker Compose provider (`deploy/compose/`) that boots a 3-node ClickHouse + Keeper + OpenTelemetry Collector cluster on a developer laptop in $60\text{ seconds}$.

---

## References

1. Sabith K Soopy, *"You can't debug what you can't see — Observability for AI Agents,"* Official Cloud Native Computing Foundation (CNCF) Blog, August 4, 2026. [https://www.cncf.io/blog/2026/08/04/you-cant-debug-what-you-cant-see-observability-for-ai-agents/](https://www.cncf.io/blog/2026/08/04/you-cant-debug-what-you-cant-see-observability-for-ai-agents/)
2. Sabith K Soopy, *"ClickHouse on AWS: Self-Managed from First Principles (46-Part Engineering Monograph Series),"* Production Notes (`productionnotes.dev`), November 2026. [https://productionnotes.dev/series/clickhouse-on-aws/](https://productionnotes.dev/series/clickhouse-on-aws/)
3. StackGen Open Source, *"`chinit`: Declarative Single-Binary ClickHouse Node Bootstrapper and Self-Healing Lifecycle Agent for Cloud VMs,"* Apache-2.0 Repository. [https://github.com/stackgenhq/chinit](https://github.com/stackgenhq/chinit)
4. Altinity Inc., *"Altinity Kubernetes Operator for ClickHouse (`pkg/chop` library decoupling PRs #2160 & #2161),"* GitHub Repository. [https://github.com/Altinity/clickhouse-operator/pull/2160](https://github.com/Altinity/clickhouse-operator/pull/2160)
5. Altinity Inc., *"Altinity Antalya ClickHouse Builds — Content-Addressed Storage (CAS) Engine (`PRs #2916–#2920`),"* GitHub Repository. [https://github.com/Altinity/ClickHouse](https://github.com/Altinity/ClickHouse)
