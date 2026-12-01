# Spoken Presentation Script — ASWF Open Source Forum 2027 (Talk A: `chinit`)

**Title:** *Replacing 3,600 Lines of Cloud-Init Bash with One Go Binary: Petabyte-Scale Pipeline & Render Telemetry on Ephemeral Cloud VMs with Open-Source `chinit` and Content-Addressed S3*  
**Duration:** ~19 minutes 30 seconds spoken (+ 30 seconds buffer for 20-minute ASWF Session Presentation slot).  
**Slide numbers match [`deck.md`](./deck.md) / [`exports/deck.pdf`](./exports/deck.pdf) (23 slides).**

---

**Slide 1 — Title Slide**

Good morning everyone, and thank you to the Academy Software Foundation and the Linux Foundation for hosting us here in Los Angeles.

I’m Sabith K Soopy, Founding Principal Engineer at StackGen. Everything I’m showing today is Apache-2.0 open source—including our VM bootstrapper `chinit`, our upstream contributions to Altinity’s `clickhouse-operator` and `ClickHouse` Content-Addressed Storage, and OpenTelemetry.

---

**Slide 2 — The Studio & Cloud Pipeline Telemetry Dilemma**

Let’s start with a problem every studio infrastructure and platform team hits when bursting workloads to the cloud.

Whether you are running thousands of Spot render nodes on OpenCue or Deadline, compiling massive OpenUSD scene graphs, or running AI and machine learning pipelines, your fleet emits thirty to a hundred terabytes a day of logs and OpenTelemetry spans.

That gives you three uncomfortable choices:
First, commercial SaaS observability at one to three dollars a gigabyte—which forces you to sample or drop ninety percent of your worker debug logs right when a pipeline TD needs them most.
Second, running open-source ClickHouse on plain Spot VMs with a `cloud-init` bash script—which looks easy on day one, and pages you at two in the morning when a Spot instance disappears and wedges your cluster.
Or third, standing up a full Kubernetes cluster with `clickhouse-operator`—which gives you a great control loop, but takes ten to fifteen percent of every database machine’s RAM and fights you whenever you want disposable local NVMe scratch disks and mixed Spot pools.

We wanted a fourth option: keep the operator’s brain, ditch the Kubernetes tax, and run directly on ephemeral cloud VMs.

---

**Slide 3 — Why 3,600 Lines of `cloud-init` Bash Fails at Scale**

Why do `cloud-init` bash scripts always collapse at scale?

Because booting a stateful database replica is not a shell script. It is a twenty-four-step state machine.

In the bash era, your Terraform or OpenTofu templates interpolate forty string variables into three separate scripts—one for writers, one for readers, one for Keepers—that immediately start drifting apart.
Even worse: on modern AWS Nitro and Graviton machines with local NVMe drives, the Linux kernel assigns `/dev/nvme0n1` and `/dev/nvme1n1` based on whichever PCIe controller responds first at boot. A bash script that formats a hardcoded device path or picks the largest unmounted disk will eventually put your persistent table catalog onto an ephemeral NVMe drive that vanishes on reboot.

And because bash has no typed retry policies and no persistent step state, a script that crashes at step fourteen of twenty-four has no idea what it already did. You can’t unit-test it without launching a live VM.

---

**Slide 4 — Diagram: 3,600 Lines of Bash vs. One Binary (`chinit`)**

This diagram shows the structural boundary we changed. On the left, three thousand six hundred lines of templated bash across three roles with folkloric `sleep` loops. On the right, a single compiled Go binary—`chinit`—driven by a small declarative YAML role spec, a cloud provider factory, a twenty-four-step retry engine, and a checksum-keyed `state.json` file.

---

**Slide 5 — Meet `chinit` (`github.com/stackgenhq/chinit`, Apache-2.0)**

We open-sourced `chinit` under the Apache-2.0 license at `github.com/stackgenhq/chinit`.

When a fresh AWS EC2 or Azure VM launches, you pass `chinit` a small YAML role spec containing data, never code—and secret *names*, never plaintext credentials.
Instead of reinventing ClickHouse XML generation with `sed`, we contributed upstream to Altinity’s `clickhouse-operator`—Pull Requests 2160 and 2161—to decouple its `pkg/chop` configuration and schema engine from the Kubernetes client. `chinit` compiles that exact battle-tested generator directly into a static Go binary.

And once the node boots in two to three minutes, `chinit` installs its own recurring systemd timers for lease renewal, online disk autoscaling, sleeping backup wakeups, and graceful Spot shutdown draining.

---

**Slide 6 — Diagram: `clickhouse-operator` (K8s) vs. `chinit` (Cloud VMs)**

Here you can see why that upstream decoupling matters. On Kubernetes, `clickhouse-operator` watches Custom Resources and reconciles Pods and PersistentVolumeClaims. On cloud VMs, `chinit` runs the exact same Altinity XML and schema libraries in-process on the host, backed by S3 or Azure Blob and a tiny serverless lease table.

---

**Slide 7 — Problem 1: Cattle VMs vs. Named ClickHouse Replicas**

The first distributed-systems mismatch on cloud VMs is identity.
Cloud Auto Scaling Groups treat servers like nameless cattle—when a Spot node dies, the replacement wakes up as `ip-10-0-1-147`.
ClickHouse Keeper, on the other hand, expects named teammates: if `reader-2` disappears, Keeper expects `reader-2` to come back as `reader-2`.

`chinit` bridges this with a numbered-badge lease protocol in DynamoDB or Azure Table Storage:
At boot, `chinit boot` performs an atomic conditional write to claim the lowest free ordinal badge—say, `reader-2`—and derives a deterministic server UUID from that badge.
Every five minutes, `chinit lease-renew` heartbeats the table and syncs `/etc/hosts`, Private DNS, and ClickHouse’s peer roster.
And when AWS sends a two-minute Spot termination notice, `chinit drain-shutdown` fails the load-balancer health check, pauses ingestion queues, asks a surviving neighbor to drop the replica cleanly, and returns the badge to the board in under six hundred milliseconds.

---

**Slide 8 — Diagram: Ordinal Lease Lifecycle**

If a machine loses power abruptly and never runs its shutdown hook, its lease expires after fifteen minutes—and surviving nodes automatically reap its stale DNS record and Keeper metadata so distributed queries never wedge.

---

**Slide 9 — Problem 2: The Graviton NVMe Boot-Disk Guard**

The second hardware trap is the Graviton NVMe enumeration race I mentioned earlier.
On `*gd` instances—like `m8gd`, `r8gd`, and `c8gd`—you have both a persistent EBS volume and one or more ultra-fast disposable local NVMe SSDs.

Instead of trusting `/dev/nvme1n1` or disk size, `chinit` inspects the hardware controller model string exposed by the kernel—distinguishing `Amazon EC2 NVMe Instance Storage` or `Microsoft NVMe Direct Disk` from network block storage.
It guarantees that your table catalog and Keeper Raft logs never touch an ephemeral drive. Then it automatically stripes multiple local NVMe drives into a `RAID-0` volume and sizes ClickHouse’s S3 cache ceiling to ninety percent of that drive—so scaling from a `2xlarge` to a `4xlarge` requires zero config changes.

---

**Slide 10 — Diagram: Hardware-Model Disk Classifier**

This guard alone eliminated an entire class of silent data-loss bugs during instance stop/start cycles and Spot family rotations.

---

**Slide 11 — Problem 3: R× Cold Storage Multiplication in Object Storage**

Now let’s talk about the biggest cost multiplier at thirty to a hundred terabytes a day.
At a hundred terabytes a day—three point zero four petabytes a month raw, compressed down to six point five eight terabytes a day with ZSTD—where does the money go?

In Generation 1 standard S3-tiered `ReplicatedMergeTree`, every replica writes its own duplicate copy of cold data to S3. With ten replicas over thirty-three days of retention, you store ten copies in S3—costing nearly fifty thousand dollars a month in cold object storage alone.
Generation 2—ClickHouse’s old Zero-Copy Replication—was deprecated upstream because storing per-part reference locks in ZooKeeper caused metadata storms at scale.

In Generation 3, `chinit` integrates with Altinity Antalya’s Content-Addressed Storage—CAS. Cold parts are content-hashed with `XXH3-128` and stored **once** (`1×`) in an unversioned S3 pool with no `{replica}` prefix. Peers attach cold parts via a zero-byte `CA_RELINK_COOKIE` pointer in two point four seconds—cutting thirty-three-day cold S3 storage from forty-nine thousand nine hundred dollars a month down to four thousand nine hundred ninety-three dollars a month.

---

**Slide 12 — Diagram: Three-Generation Fleet Evolution**

That single architectural shift—from `R×` per-replica S3 buckets to `1×` Content-Addressed S3 paired with Spot NVMe readers—saves roughly forty-five thousand dollars a month, or over half a million dollars a year, on a single hundred-terabyte-a-day telemetry cluster.

---

**Slide 13 — Inside the 100 TB/Day Spot + NVMe + CAS Data Flow**

Here is how the four roles work together in continuous motion at a hundred terabytes a day:

First, the Writers fleet: `writer-0` stays pinned On-Demand as our maintenance and backup-wake anchor, while `writer-1` through `writer-9` run one hundred percent Spot on Graviton `*gd` instances. Crucially, high-rate inserts and one-gigabyte wide-part ZSTD compactions happen on the writer’s local NVMe SSD at multi-gigabyte-per-second throughput—completely eliminating the sixty-five-percent EBS `%iowait` wall we hit on standard `gp3` disks.
Second, a three-node On-Demand Keeper quorum coordinates Raft metadata.
Third, once parts age past the hot window, they flush once over the free VPC S3 Gateway Endpoint into the shared `1×` CAS pool.
Fourth, our Readers fleet runs one hundred percent Spot. Readers never eagerly download the S3 pool; they attach cold parts in two point four seconds with zero bytes transferred, and use their local `1.8 GB/s` NVMe SSDs strictly as a lazy SLRU byte-range cache for the exact columns live queries scan.

---

**Slide 14 — Live Chaos Benchmark: 81.86 TB/Day Across 100% Spot Reclaims**

We didn’t trust spreadsheet math—we chaos-tested this live.
We parked a cluster on one hundred percent Spot writers and one hundred percent NVMe Spot readers and fired an eighty-one point eight six terabyte-per-day `S3Queue` burst—four hundred sixty-six thousand records per second—straight through an active AWS Spot capacity squeeze with fifteen Spot launches and six real AWS Spot reclaims in a hundred minutes.

The result: all six out of six surviving and replacement replicas converged to the exact same row count—three hundred thirty-four million, seven hundred thirty-nine thousand, seven hundred sixty-seven rows—with zero data loss, a forty-nine-second backlog drain, zero cold-reader query blackholes thanks to `:8123/replicas_status` load-balancer gating, and a forty-six percent drop in hourly compute burn.

---

**Slide 15 — Diagram: 81.86 TB/Day Spot Chaos Telemetry**

Notice on the bottom right why local NVMe on writers mattered during Spot churn: when two scaled-out writers and two replacement Spot readers simultaneously fetched forty-eight gigabytes of hot delta parts over port 9010, baseline `gp3` disks spiked to eighty-five percent `%iowait`, whereas `*gd` local NVMe absorbed the backfill and compactions without breaking a sweat.

---

**Slide 16 — What a 12-Hour 30.4 TB/Day Soak ($0.0029/GB) Exposed**

A ten-minute burst tests your pipes; a twelve-hour soak tests your edge cases.
We ran a continuous thirty-point-four terabyte-per-day soak—ingesting five point nine seven billion rows, or eleven point eight terabytes of raw NDJSON—at a total measured AWS cost of thirty-three dollars and ninety cents Spot-blended. That is **point-two-nine cents per gigabyte** (`$0.0029/GB`).

And hour nine exposed four subtle bugs that we fixed in `chinit` and upstream C++:
First, our health probe initially false-aborted three seconds after a scale-out because a ten-second-old replica briefly reports `is_readonly=1` while attaching in Keeper; monitors must exempt the six-minute fresh-joiner window.
Second, rolling an AMI with a new table TTL triggered ClickHouse `Code: 342 METADATA_MISMATCH`; `chinit` now runs an idempotent `ALTER TABLE ... MODIFY TTL` convergence step before starting `S3Queue`.
Third and fourth, we audited the C++ CAS engine in `Altinity/ClickHouse` and opened four upstream C++ pull requests—`#2916` through `#2920`—to stop idle garbage-collection S3 request churn, auto-prune retired ASG mount tombstones, and handle AWS S3 `Suspended` bucket versioning (`Code: 48`).

---

**Slide 17 — Diagram: Upstream C++ CAS GC Short-Circuit (`Altinity/ClickHouse#2916–2920`)**

By suppressing `gc/hb` heartbeat PUTs when no fold round is in flight, caching terminal `/mount` ETags and `CasFoldSeal` reads in memory, and gating forced ninth-tick folds on `changed_shards > 0`, idle cluster S3 API traffic drops to near zero.

---

**Slide 18 — Sleeping Backup Replicas (`chinit backup-wake`)**

Another advantage of controlling the VM lifecycle in `chinit` is what we call the **sleeping backup replica**.
Instead of paying 24/7 compute for a backup node that works for twenty minutes a night, `backup-0` stays powered off at zero compute cost all day.
At 02:00 UTC, On-Demand `writer-0` runs `chinit backup-wake`: it starts `backup-0` via the cloud API, `backup-0` zero-byte relinks the `1×` CAS pool, syncs recent hot deltas, writes an air-gapped snapshot to an Object-Locked S3 vault, emits an OpenTelemetry span, and powers itself back off—cutting backup compute cost by over ninety-five percent.

---

**Slide 19 — Diagram: Sleeping Backup Replica Lifecycle**

This pattern is also ideal for studio archival pipelines where daily or per-show telemetry snapshots need immutable Object-Locked storage without 24/7 idle instances.

---

**Slide 20 — Verified 100 TB/Day Cost Scorecard ($0.0015 – $0.0028/GB)**

Feel free to screenshot this scorecard.
At a hundred terabytes a day—three point zero four petabytes a month—our all-in AWS cluster cost is **four thousand seven hundred and four dollars a month** at seven-day retention (**$0.0015 per gigabyte**), and **eight thousand six hundred thirty-eight dollars a month** at thirty-three-day retention (**$0.0028 per gigabyte**).

One critical FinOps tip on row four: for a thirty-three-day retention window, keep your CAS pool in S3 Standard (`lifecycle_days_to_ia = 0`). If you transition objects to S3 Standard-IA at day thirty and ClickHouse TTL deletes them at day thirty-three, AWS charges a thirty-day minimum storage early-deletion penalty that makes those final three days five times more expensive!

---

**Slide 21 — Honest Trade-Offs: When to Use `chinit` vs. `clickhouse-operator`**

Because this is an engineering forum, not a pitch, let’s be explicit about when you should *not* use `chinit`.
If you already run a shared Kubernetes platform and want to bin-pack twenty-five small databases under two hundred gigabytes onto shared nodes, or if you need a sixteen-shard write matrix, stick with `clickhouse-operator` on Kubernetes—it excels there.
Use `chinit` when your telemetry workload is heavy enough to own whole VMs, when you want effortless local NVMe caching and mixed Spot reader fleets, when you want one hundred percent of VM RAM dedicated to ClickHouse, or when you deploy into isolated cloud environments without an EKS or AKS control plane.
And because both tools share Altinity’s `pkg/chop` engine, your ClickHouse XML and schema definitions stay compatible across both.

---

**Slide 22 — Try It Locally in 60 Seconds & Five Takeaways**

You don’t need an AWS or Azure account to try this. Clone `github.com/stackgenhq/chinit`, `cd deploy/compose`, and run `docker compose up -d`. The built-in `-cloud compose` provider boots a three-node ClickHouse + Keeper + OpenTelemetry Collector cluster on your laptop in sixty seconds.

To recap our five takeaways:
1. Replace multi-thousand-line `cloud-init` bash scripts with a typed state machine and checksummed config bundles.
2. Reuse Kubernetes operator libraries (`pkg/chop`) in-process on VMs instead of maintaining duplicate config templates.
3. Classify disks by hardware controller model string, never kernel `/dev/nvme*` enumeration order.
4. Combine `1×` S3 CAS, zero-byte relinks, and Spot NVMe readers to run petabyte telemetry at `$0.0015` to `$0.0028` per gigabyte.
5. Gate load balancers on `:8123/replicas_status` and exempt fresh joiners in health probes.

---

**Slide 23 — Thank You & Open-Source Links**

Everything we covered—the Apache-2.0 source code, Terraform and OpenTofu modules, Docker Compose harness, upstream C++ and Go PRs, and our forty-six-part engineering series—is live at `github.com/stackgenhq/chinit` and `productionnotes.dev`.

Thank you, and I’d love to take your questions!
