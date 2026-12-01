# Speaker Notes & Multi-Conference CFP Package — Talk F: 100 TB/Day Observability with Grafana Scenes, OpenTelemetry & ClickHouse CAS

- **Canonical Talk Directory:** [`talks/grafanacon-otel-clickhouse-100tb-2027/`](/Users/sabithks/src/github.com/sks/sks.github.io/talks/grafanacon-otel-clickhouse-100tb-2027)
- **Open-Source & Foundation Anchors:**
  - **Official CNCF Blog Feature (Aug 4, 2026):** [*"You Can't Debug What You Can't See — Observability for AI Agents"*](https://www.cncf.io/blog/2026/08/04/you-cant-debug-what-you-cant-see-observability-for-ai-agents/)
  - **Open-Source Repository (Apache-2.0):** [`github.com/stackgenhq/chinit`](https://github.com/stackgenhq/chinit) (ships with `otel/opentelemetry-collector-contrib` + ClickHouse + Keeper in `deploy/compose/compose.yaml`)
  - **Upstream ClickHouse & Altinity PRs:** `ClickHouse/ClickHouse#131832–#131835` (`S3Queue` scheduler pool & idle unregister), `Altinity/ClickHouse#2916–#2920` (Content-Addressed Storage C++ engine), `Altinity/clickhouse-operator#2160–#2161`
- **Target Open Conference CFPs (Sorted by Deadline):**
  1. **Jan 11, 2027:** **GrafanaCON 2027** (New York, NY — Flagship Global Observability Conference!) — [pretalx.com/grafanacon-2027/cfp](https://pretalx.com/grafanacon-2027/cfp)
  2. **Jan 1 / 19 / 31, 2027:** **DevOpsDays Raleigh / Atlanta / Nashville 2027** — [devopsdays.org/events/2027-raleigh/propose](https://devopsdays.org/events/2027-raleigh/propose/)
  3. **Jan 31, 2027:** **KCD Texas 2027** (CNCF Kubernetes Community Days, Austin, TX) — [kcdtexas.org/2027/cfp](https://kcdtexas.org/2027/cfp/)

---

## 1. Ready-to-Paste CFP Submissions Tailored by Conference Track

### Variant A — Flagship Observability & Grafana Track (`GrafanaCON 2027` — New York, NY)
* **Title:** *100 TB/Day Observability for Humans and AI Agents: Grafana Scenes, OpenTelemetry Span Logs, and ClickHouse Content-Addressed S3 at $0.0015/GB*
* **Abstract (Copy-Paste):**
  > Modern observability platforms now serve two distinct 3 AM consumers simultaneously: human on-call engineers navigating interactive **Grafana Scenes** log and trace explorers, and autonomous SRE AI agents querying metrics, logs, and traces via Model Context Protocol (MCP). Operating a unified backend for both consumers at **30–100 TB/day (`3.04 PB/month`)** exposes every hidden bottleneck in query translation, cardinality management, object-storage ingestion, and cold-tier cost.
  >
  > Building on our August 2026 CNCF Blog feature (*"You Can't Debug What You Can't See — Observability for AI Agents"*) and 124 PRs building our Grafana Scenes LogExplorer app for ClickHouse, we walk through the end-to-end architecture and real benchmark telemetry of a petabyte-scale open-source observability stack:
  > 1. **Dual-Consumer OTel Schema & Correlation:** Propagating W3C `traceparent` across agent `plan → gather → present` spans, preventing Prometheus cardinality explosions on `session_id`, and joining Grafana traces to ClickHouse `otel_logs` via 32-char OTel hex IDs.
  > 2. **Sub-Second Grafana Scenes Full-Text Search on ClickHouse LTS:** How we debugged three undocumented production traps (`Code: 344`, `Code: 80`, `Code: 46`) when deploying ClickHouse's inverted `TYPE text(tokenizer = 'split') GRANULARITY 1` skipping index—skipping 97.6% of granules on multi-word searches—and bridged hot `ReplicatedMergeTree` to cold Apache Iceberg with Altinity's `Hybrid` table engine.
  > 3. **100 TB/Day at $0.0015–$0.0028/GB (`chinit` + Content-Addressed S3):** Stopping a 16.8M-request `S3Queue` API storm (upstream `ClickHouse/ClickHouse#131832–#131835`), combining `1×` Content-Addressed S3 (`XXH3-128`) with 100% `*gd` Spot readers and `1.8 GB/s` local NVMe caches (validated in an 81.86 TB/day Spot chaos test and a 12-hour 30.4 TB/day soak), and booting the entire OTel + ClickHouse stack locally in 60 seconds with open-source `stackgenhq/chinit`.

### Variant B — Cloud-Native / OpenTelemetry / CNCF Track (`KCD Texas 2027`, `DevOpsDays 2027`)
* **Title:** *Petabyte-Scale OpenTelemetry without the SaaS Bill: Ingesting 100 TB/Day of Traces and Agent Telemetry into ClickHouse at $0.0015/GB*
* **Abstract (Copy-Paste):**
  > Ingesting 30–100 TB/day of OpenTelemetry traces, logs, and AI agent session timelines into commercial SaaS observability platforms costs over $1.5M/year, forcing engineering teams to drop or aggressively sample telemetry right when incidents strike.
  >
  > In this session, we share how we built an open-source, self-healing OpenTelemetry + ClickHouse + Grafana observability pipeline capable of ingesting 30–100 TB/day at a verified **$0.0015/GB (7-day)** to **$0.0028/GB (33-day)**. We cover decoupling OTel Collector bursts via `S3Queue` (and the three upstream C++ patches we contributed to `ClickHouse/ClickHouse#131832–#131835`), enabling sub-second full-text log search via `TYPE text` skipping indexes, eliminating `R×` cold S3 replication with Content-Addressed Storage (`1×` cold S3 + `1.8 GB/s` Spot NVMe caches), and bootstrapping the stack via our Apache-2.0 Go binary `stackgenhq/chinit`.

---

## 2. Block Timing Breakdown (Adaptable to 20-Min, 30-Min, and 45-Min Slots)

| Slides | Section | 20-Min Slot | 30-Min Slot | 45-Min Slot |
| :---: | :--- | :---: | :---: | :---: |
| **1–3** | Hook: Dual Consumers at 3 AM (Grafana Scenes Humans vs. MCP AI Agents) | `02:30` | `04:00` | `06:00` |
| **4–6** | Part 1: OTel Agent Spans (`plan→gather→present`), Cardinality & MCP Tool Design | `03:30` | `05:30` | `08:30` |
| **7–8** | Part 2: 30–100 TB/Day `S3Queue` Ingest & Stopping the 16.8M S3 API Storm | `02:30` | `04:00` | `06:30` |
| **9–11** | Part 3: Sub-Second Grafana Scenes LogExplorer with ClickHouse `TYPE text` & Hybrid Iceberg | `04:00` | `06:00` | `09:30` |
| **12–14** | Part 4: `1×` S3 CAS + `1.8 GB/s` Spot NVMe Readers + Live Chaos/Soak Economics ($0.0015/GB) | `04:00` | `06:00` | `09:30` |
| **15–16** | 5 Takeaways & 60-Second Local OTel + ClickHouse Docker Compose Stack | `01:30` | `02:30` | `03:00` |
| **Total** | **Spoken Presentation + Q&A Buffer** | **`18:00` (+2m)** | **`28:00` (+2m)** | **`43:00` (+2m)** |
