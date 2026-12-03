(function () {
  var mount = document.getElementById("ch-cas-lifecycle-d3");
  if (!mount) return;

  function boot() {
    if (window.d3) {
      init(window.d3);
      return;
    }
    var s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js";
    s.crossOrigin = "anonymous";
    s.referrerPolicy = "no-referrer";
    s.onload = function () {
      if (window.d3) init(window.d3);
    };
    s.onerror = function () {
      mount.innerHTML =
        '<p style="padding:1rem;border:1px solid var(--pn-border,#30363d);border-radius:8px;">Unable to load D3.js visualization from CDN.</p>';
    };
    document.head.appendChild(s);
  }

  function init(d3) {
    var C = {
      s3raw:  "#f59e0b",
      writer: "#f97316",
      mv:     "#ec4899",
      cas:    "#a855f7",
      keeper: "#10b981",
      reader: "#38bdf8",
      perf:   "#ef4444",
      dim:    "#475569"
    };

    var ENGINES = {
      ReplicatedMergeTree: {
        label: "ReplicatedMergeTree (Append-Only Logs / Events)",
        partNote: "Every insert writes an immutable sorted part (e.g. 202612_1_1_0). Background merges concatenate and re-sort parts without dropping rows.",
        mvRole: "Materialized View transforms/filters raw S3Queue JSONEachRow blocks and inserts every event row into ReplicatedMergeTree.",
        mergeRule: "Keep all rows sorted by ORDER BY (tenant_id, event_type, ts). Produces large ~1 GiB wide parts whose XXH3-128 column blobs live 1× in S3 CAS."
      },
      ReplacingMergeTree: {
        label: "ReplacingMergeTree(updated_at) (Upserts / Mutable Entities)",
        partNote: "Inserts still write immutable parts immediately (no read-before-write penalty!). Duplicate primary keys coexist across parts until a background merge runs.",
        mvRole: "Materialized View extracts latest entity state from S3Queue stream and appends versioned rows into ReplacingMergeTree.",
        mergeRule: "During background merge (t=9), rows with identical ORDER BY key collapse to the single row with highest version (updated_at), writing new deduplicated CAS blobs."
      },
      SummingMergeTree: {
        label: "SummingMergeTree(bytes, requests) (Metric Counters)",
        partNote: "Pre-sums numeric columns within the 1,048,545-row insert block at t=3 before writing the initial part, often shrinking part byte size by 10–50×.",
        mvRole: "Often used as a 2nd cascaded Materialized View target (`GROUP BY toStartOfMinute(ts), tenant_id`) fed automatically whenever the raw table receives a block.",
        mergeRule: "Background merge adds numeric columns for matching ORDER BY keys; many compressed column blobs fit inside the 16 MiB CAS inline manifest budget!"
      },
      AggregatingMergeTree: {
        label: "AggregatingMergeTree (uniqCombined / Quantile Sketches)",
        partNote: "Stores binary AggregateFunction(uniq, UInt64) / quantileTDigest states in .bin columns instead of raw values.",
        mvRole: "Materialized View executes `SELECT ..., uniqState(user_id), quantileTDigestState(0.99)(latency_ms) GROUP BY ...` synchronously at t=2 during insert!",
        mergeRule: "Background merge combines binary sketch states via merge() without rescanning raw events; queries read with `-Merge` combinators (`uniqMerge`)."
      }
    };

    var STEPS = [
      {
        t: "t=0",
        title: "t=0 · Raw NDJSON Lands & Multi-Writer S3Queue Claim via Keeper",
        phase: "INGEST DISCOVERY & LOCKING",
        color: C.s3raw,
        activeNodes: ["s3_ingest", "keeper", "w0", "w1"],
        activeFlows: ["f_s3_w0", "f_s3_w1", "f_w0_zk_claim", "f_w1_zk_claim"],
        cpp: "StorageObjectStorageQueue::threadFunc() → ObjectStorageQueueOrderedFileMetadata::trySetProcessing()",
        what: "Producers drop compressed NDJSON batches (`batch_42.ndjson.zst`, `batch_43.ndjson.zst`) into `s3://ingest-bucket/`. Multiple writers (`writer-0`, `writer-1`) poll the prefix in parallel. Before downloading a byte, each writer executes an atomic Keeper check-and-set under `/clickhouse/s3queue/<uuid>/processing/<file_hash>` so `writer-0` claims `batch_42` and `writer-1` claims `batch_43` with zero duplicate processing.",
        partState: "No MergeTree part exists yet. Only raw row-oriented JSON lines sitting in S3 (`batch_42.ndjson.zst`) and an ephemeral `/processing/<hash>` lock in ClickHouse Keeper.",
        perfHit: "⚠️ Performance Hit #1 (Tiny-File S3 LIST & Keeper Lock Overhead): Every NDJSON file costs 1 S3 GET + 2 Keeper Raft writes (/processing → /processed). Uploading 10 KB files stalls Keeper; batch upstream files to 50–250 MB compressed (~500k–2M rows/file).",
        latency: "~4–10 ms (S3 LIST + Keeper ephemeral znode claim)",
        metrics: [
          ["Active Actor", "writer-0 & writer-1 (S3Queue threads)"],
          ["Keeper Znode", "/clickhouse/s3queue/.../processing/<hash>"],
          ["Part Status", "None (Pre-parse)"],
          ["Bottleneck", "Keeper Raft ops/sec if files < 5 MB"]
        ]
      },
      {
        t: "t=1",
        title: "t=1 · Streaming Decompression & JSONEachRow Row-to-Column Pivot in RAM",
        phase: "NDJSON PARSING TO ICOLUMN VECTORS",
        color: C.writer,
        activeNodes: ["s3_ingest", "w0", "ram_block"],
        activeFlows: ["f_s3_w0", "f_w0_ram"],
        cpp: "ReadBufferFromS3 → ZstdInflatingReadBuffer → JSONEachRowRowInputFormat::readRow()",
        what: "`writer-0` opens a streaming HTTP GET (`ReadBufferFromS3`) and pipes bytes through `ZstdInflatingReadBuffer` without staging the file to disk. `JSONEachRowRowInputFormat` scans each `\\n`-delimited JSON object and pivots row fields directly into contiguous C++ columnar vectors (`MutableColumns`: `ColumnDateTime64`, `ColumnLowCardinality`, `ColumnUInt64`, `ColumnString`) until `max_insert_block_size` (1,048,545 rows) is reached.",
        partState: "In-Memory Unsorted `Chunk` / `Block` (~1.04M rows). Each column is now a separate contiguous array in RAM rather than interleaved JSON text.",
        perfHit: "⚠️ Performance Hit #2 (JSON Key Parsing CPU & Per-Thread RAM): Parsing untyped JSON strings and dynamically resolving keys burns 30–45% of writer CPU. Also, `s3queue_processing_threads_num × max_insert_block_size` determines peak in-flight RAM (`Code: 241 MEMORY_LIMIT_EXCEEDED` if oversized).",
        latency: "~180–450 ms per 1M-row NDJSON block (CPU bound)",
        metrics: [
          ["C++ Parser", "JSONEachRowRowInputFormat"],
          ["In-Memory Unit", "Block / Chunk (1,048,545 rows)"],
          ["Column Buffers", "IColumn contiguous arrays in RAM"],
          ["Bottleneck", "CPU JSON parsing & RAM per thread"]
        ]
      },
      {
        t: "t=2",
        title: "t=2 · Where the Materialized View Kicks In (Synchronous Insert Trigger!)",
        phase: "MATERIALIZED VIEW PIPELINE",
        color: C.mv,
        activeNodes: ["w0", "ram_block", "mv_pipe"],
        activeFlows: ["f_w0_ram", "f_ram_mv"],
        cpp: "PushingToViewsChain → StorageMaterializedView → InterpreterSelectQuery (over in-memory Block)",
        what: "In ClickHouse, an `S3Queue` table stores ZERO data on disk, and a `Materialized View` is NOT a periodic background refresh job like in Postgres. The exact millisecond `JSONEachRowRowInputFormat` flushes a 1,048,545-row `Block`, `PushingToViewsChain` intercepts that in-memory `Block` and runs the Materialized View's `SELECT` transformation synchronously on those RAM vectors, forwarding the transformed block to `events_cas` (`ReplicatedMergeTreeSink`)!",
        partState: "Transformed In-Memory `Block` emerging from the Materialized View's `SELECT` pipeline, ready to be partitioned and sorted into a MergeTree Data Part.",
        perfHit: "⚠️ Performance Hit #3 (Synchronous MV Fan-Out Amplification): Because MVs execute synchronously inside the insert pipeline, attaching N Materialized Views to one S3Queue table multiplies CPU sorting and part creation by N× on the writer!",
        latency: "~15–80 ms in-memory vector transformation (per attached MV)",
        metrics: [
          ["Trigger Mechanism", "PushingToViewsChain (Synchronous)"],
          ["Input to MV", " ONLY the newly parsed 1.04M-row Block"],
          ["Target Engine", "ReplicatedMergeTree (events_cas)"],
          ["Bottleneck", "N attached MVs = N× part writes per insert"]
        ]
      },
      {
        t: "t=3",
        title: "t=3 · What Is a 'Data Part'? Sorting, 8,192-Row Granules, primary.idx & ZSTD .bin",
        phase: "MERGETREE PART & GRANULE BUILD",
        color: C.writer,
        activeNodes: ["mv_pipe", "part_builder"],
        activeFlows: ["f_mv_part"],
        cpp: "ReplicatedMergeTreeSink → MergedBlockOutputStream → MergeTreeDataPartWriterWide",
        what: "A ClickHouse **Data Part** (`tmp_insert_202612_1_1_0`) is an immutable, self-contained mini-database for one insert block in one partition (`202612`). `writer-0` sorts the 1.04M rows in RAM by `ORDER BY (tenant_id, event_type, ts)`, then slices them into **128 Granules of 8,192 rows each** (`index_granularity = 8192`). It writes the first key of every 8,192-row granule into `primary.idx` (only 128 entries!), records compressed byte offsets in `.cmrk2` mark files, and ZSTD-compresses each column into `<col>.bin` (15.2× compression).",
        partState: "Temporary Part `tmp_insert_202612_1_1_0`: contains small metadata/index files (`count.txt`, `columns.txt`, `checksums.txt`, `primary.idx`, `.cmrk2`) + large compressed column files (`ts.bin`, `tenant_id.bin`, `user_id.bin`, `payload.bin`).",
        perfHit: "⚠️ Performance Hit #4 (O(N log N) Sort + ZSTD Compression + Too Many Parts): Sorting 1M rows and ZSTD-compressing columns is CPU-intensive. If inserts are not batched, creating hundreds of tiny parts/sec overwhelms background merges and triggers `Code: 252 (TOO_MANY_PARTS)`!",
        latency: "~120–300 ms (in-memory sort + ZSTD level 1 compression)",
        metrics: [
          ["Part Granularity", "8,192 rows = 1 Granule (128 granules/1M rows)"],
          ["Sparse Index", "primary.idx (1 entry per 8,192 rows = ~4 KB!)"],
          ["Mark Files", "<col>.cmrk2 (maps granule # -> .bin byte offset)"],
          ["Bottleneck", "Sort + ZSTD CPU; tiny inserts -> Code 252"]
        ]
      },
      {
        t: "t=4",
        title: "t=4 · CAS Phase A Overlay: Splitting Inline Metadata (<=1 MiB) vs. XXH3-128 Blobs",
        phase: "CAS OVERLAY CLASSIFICATION",
        color: C.cas,
        activeNodes: ["part_builder", "cas_overlay"],
        activeFlows: ["f_part_cas"],
        cpp: "ContentAddressedMetadataStorageTransaction::writeFile() → Cas::PartWriteTxn (Phase A)",
        what: "On stock S3 disks, one part writes 45+ separate S3 objects (a tiny-file PUT storm). On Antalya CAS (`metadata_type = cas`), the transaction overlay intercepts `writeFile()` and splits files into two classes: (A) **Inline Class (`<= 1 MiB`, up to `16 MiB/part`)**: `count.txt`, `columns.txt`, `checksums.txt`, `primary.idx`, and small `.cmrk2` marks stay in RAM to be embedded directly inside the `.zst` Part Manifest! (B) **Blob Class (`> 1 MiB` column `.bin` files)**: stream-hashed with `XXH3-128` (`cas_blob_hash`) and prepended with a fixed **256-byte ASCII-padded JSON envelope (`blob_header_len = 256`)**.",
        partState: "Staged in CAS Transaction Overlay: 1 `.zst` `cas_part_manifest` buffer (holding all inline metadata/index files in its raw payload zone) + content-addressed `BlobRef = (XXH3_128, digest)` column payloads.",
        perfHit: "⚡ Massive Savings (Eliminates 85% of S3 PUT Requests): By packing `count.txt`, `columns.txt`, `checksums.txt`, `primary.idx`, and small marks inside the single `.zst` manifest, CAS eliminates 15–40 small S3 PUTs per part!",
        latency: "~5–15 ms (XXH3-128 hashing runs at >10 GB/s in RAM/scratch)",
        metrics: [
          ["Inline Budget", "<= 1 MiB/file, <= 16 MiB/part -> 0 separate S3 keys"],
          ["Inlined Files", "count.txt, columns.txt, checksums, primary.idx, .cmrk2"],
          ["Blob Files", "ts.bin, tenant_id.bin, payload.bin (256B header + ZSTD)"],
          ["Blob Key Shape", "s3://cas-pool/blobs/xxh3/<hex[0:2]>/<hex>"]
        ]
      },
      {
        t: "t=5",
        title: "t=5 · CAS Phase B: The 4-Step Durable Publish (stageManifest → precommitAdd → putBlob → promote)",
        phase: "DURABLE S3 CAS PUBLISH",
        color: C.cas,
        activeNodes: ["cas_overlay", "s3_cas_pool"],
        activeFlows: ["f_cas_s3pool"],
        cpp: "Cas::PartWriteTxn::commit() [src/Disks/.../ContentAddressed/Pool/CasPartWriteTxn.cpp]",
        what: "`PartWriteTxn` publishes to the shared S3 CAS pool in strict causal order: ① **`stageManifest`**: `PUT If-None-Match: *` writes `cas/manifests/writer-0/.../000001.zst` (with all inline files inside!). ② **`precommitAdd`**: appends a `+1 Precommit` edge to `cas/ns/stream/<life_id>/_log/` BEFORE any blob upload so a concurrent GC fold can never delete a blob being adopted! ③ **`putBlob` Fan-Out (64 threads)**: runs `HEAD blobs/xxh3/...` — if absent (404), uploads the blob; if present (200) and no `blob-intents/` exists, **adopts the existing blob with 0-byte upload**! ④ **`promote`**: appends ref-log transition `Precommit → Committed`.",
        partState: "Durably committed in S3 CAS Pool (`1.00×` shared storage): `blobs/xxh3/a1/a1b2...` holds the column bytes, `cas/manifests/writer-0/.../000001.zst` holds the manifest + inline files, and `cas/ns/stream/<writer_life>/_log/` holds the `Committed` ref.",
        perfHit: "⚠️ Performance Hit #5 (Sequential S3 Conditional PUT RTTs): Steps ①, ②, ③, and ④ require 4 sequential S3 round-trips (~60–140 ms total). That is why high-rate 100 TB/day clusters use `tiered_cas` (landing hot inserts on local NVMe first and aging merged 1 GiB parts to CAS) or batch 1M-row S3Queue blocks!",
        latency: "~60–140 ms (4 sequential S3 phases; blob uploads parallelized across 64 threads)",
        metrics: [
          ["Step 1", "stageManifest (.zst manifest + inline files)"],
          ["Step 2", "precommitAdd (+1 ref-log edge BEFORE blob HEAD/PUT)"],
          ["Step 3", "putBlob (64-thread fan-out: HEAD -> PUT or 0-byte adopt)"],
          ["Step 4", "promote (ref-log Precommit -> Committed)"]
        ]
      },
      {
        t: "t=6",
        title: "t=6 · ClickHouse Keeper Commit: Block Dedup, Block Numbering & Replication Log",
        phase: "KEEPER CONTROL-PLANE COMMIT",
        color: C.keeper,
        activeNodes: ["w0", "keeper"],
        activeFlows: ["f_w0_zk_commit"],
        cpp: "StorageReplicatedMergeTree::commitPart() & ObjectStorageQueueMetadata::setProcessed()",
        what: "Once promoted in S3 CAS, `writer-0` commits one multi-op Raft transaction in ClickHouse Keeper: (1) checks `/blocks/<dedup_hash>` so if `S3Queue` ever crashes and retries `batch_42`, Keeper deduplicates it as a no-op; (2) allocates monotonic block number `/block_numbers/202612/block-000001` → canonical part name `202612_1_1_0` (re-keying the CAS ref via `moveRefExact` if needed); (3) creates `/replicas/writer-0/parts/202612_1_1_0`; and (4) appends `GET_PART 202612_1_1_0` to `/log/log-000001`. Finally, `S3Queue` moves `batch_42` from `/processing` → `/processed`.",
        partState: "Active & visible on `writer-0` as `202612_1_1_0`! Keeper `/log/log-000001` now advertises `GET_PART 202612_1_1_0 (source_replica: writer-0)` to all peer writers and readers.",
        perfHit: "⚡ Why Keeper Never Explodes in CAS: Unlike legacy `allow_remote_fs_zero_copy_replication` (which wrote 1 znode per file per part per replica in Keeper and crashed Raft RAM), CAS writes ZERO blob paths or blob locks to Keeper—only 1 znode for the part name!",
        latency: "~2–5 ms (single multi-op Raft commit in ClickHouse Keeper)",
        metrics: [
          ["Dedup Znode", "/clickhouse/tables/.../blocks/<block_hash>"],
          ["Part Znode", "/replicas/writer-0/parts/202612_1_1_0"],
          ["Queue Log", "/log/log-000001: GET_PART 202612_1_1_0"],
          ["Zero-Copy Znodes", "ZERO (all blob refs live in S3 CAS)"]
        ]
      },
      {
        t: "t=7",
        title: "t=7 · Multi-Reader Zero-Byte Relink (CA_RELINK_COOKIE: T1 Precommit → T2 Confirm → T3 Promote)",
        phase: "3-PHASE ZERO-BYTE RELINK",
        color: C.reader,
        activeNodes: ["keeper", "w0", "s3_cas_pool", "r0", "r1"],
        activeFlows: ["f_zk_readers", "f_w0_r0_relink", "f_w0_r1_relink", "f_readers_s3_relink"],
        cpp: "DataPartsExchange::Service & DataPartsExchange::Fetcher [src/Storages/MergeTree/DataPartsExchange.cpp]",
        what: "Keeper wakes `reader-0` and `reader-1`. Each reader calls `writer-0` over HTTP (`:9010`) advertising `cas_pool_uuid` and `cas_capabilities=relink_confirm`. Because they share the same CAS pool, `writer-0` responds with cookie `cas_relink=part_manifest_v2` (`CA_RELINK_COOKIE`), `cas_source_token`, and **ONLY the ~8 KiB `.zst` manifest body (ZERO `.bin` column bytes!)**. Each reader runs: **T1 (Precommit)**: stages its own manifest & appends `+1 Precommit` in S3 (0 blob HEADs!); **T2 (Confirm)**: `POST cas_confirm` to `writer-0`, which does 1 `GET` on `gc/server-roots/writer-0/mount` to prove its `ServerUUID` still holds the lease; **T3 (Promote)**: promotes ref in S3 and registers `/replicas/reader-N/parts/202612_1_1_0` in Keeper.",
        partState: "Part `202612_1_1_0` is now active on `writer-0`, `reader-0`, AND `reader-1`! Total column `.bin` copies in S3 = **1.00×**. Total `.bin` bytes transferred across the network between replicas = **0 bytes**.",
        perfHit: "⚡ Massive Replication Win: Traditional replication streams 100% of compressed `.bin` bytes from `writer-0` to every reader over `:9010` and re-uploads N copies to S3. CAS relink transfers ~8 KiB of manifest metadata and completes in ~25–50 ms regardless of whether the part is 10 MB or 10 GB!",
        latency: "~25–50 ms regardless of part byte size (0 column bytes transferred!)",
        metrics: [
          ["Wire Cookie", "cas_relink = part_manifest_v2 (CA_RELINK_COOKIE)"],
          ["Bytes Transferred", "~8 KiB manifest (0 bytes of .bin column data)"],
          ["Phase T1 -> T2 -> T3", "+1 Precommit -> Mount Slot Lease Confirm -> Promote"],
          ["S3 Storage Multiplier", "1.00× across all writers & readers"]
        ]
      },
      {
        t: "t=8",
        title: "t=8 · Multi-Reader SELECT: RAM Manifest Cache (0 S3 Metadata GETs) + Offset-256 Ranged Blob Read",
        phase: "READER QUERY & GRANULE PRUNING",
        color: C.reader,
        activeNodes: ["s3_cas_pool", "r0", "r1", "query_out"],
        activeFlows: ["f_s3_readers_range", "f_r0_query", "f_r1_query"],
        cpp: "ContentAddressedMetadataStorage → ManifestDecodeCache → MergeTreeReaderWide → ReadBufferFromFileView",
        what: "A user `SELECT ... WHERE tenant_id = 'acme' AND ts >= ...` hits `reader-0` or `reader-1`. Because `count.txt`, `columns.txt`, `checksums.txt`, `primary.idx`, and small `.cmrk2` marks were **inlined inside the manifest** and cached in `ManifestDecodeCache` (128 MiB) during relink, `reader-0` issues **ZERO S3 requests for metadata or index files**! It binary-searches `primary.idx` in RAM, prunes 128 granules down to the 2 matching granules, reads their byte range `[offset_start, offset_end)` from `.cmrk2`, and issues 1 ranged `GET` (`Range: bytes=(256 + offset_start)-(256 + offset_end - 1)`) directly against `s3://cas-pool/blobs/xxh3/...`, populating its local `1.8 GB/s` NVMe SLRU cache!",
        partState: "In-memory `ManifestDecodeCache` holds all part metadata & indexes; local NVMe `cas_cache` holds only the hot 4–32 MiB column byte ranges actually scanned by `SELECT` queries.",
        perfHit: "⚠️ Performance Hit #6 (Cold S3 First-Byte Latency vs. Local NVMe Cache): A cold ranged GET to S3 takes ~15–35 ms TTFB. Once that byte range warms `reader-0`'s local `*gd` NVMe SSD cache (`1.8 GB/s`), subsequent queries read at `< 0.5 ms` with 0 S3 requests!",
        latency: "0 S3 metadata GETs · ~15–35 ms cold S3 range GET · <1 ms warm NVMe hit",
        metrics: [
          ["Metadata & Index GETs", "0 S3 requests (served from RAM ManifestDecodeCache)"],
          ["Granule Pruning", "Binary search inlined primary.idx -> exact byte range"],
          ["Blob Envelope Skip", "Range: bytes=(256 + start)-(256 + end - 1)"],
          ["Reader NVMe Cache", "Lazy SLRU (1.8 GB/s on *gd instance store)"]
        ]
      },
      {
        t: "t=9",
        title: "t=9 · Background Merges, Engine Compaction Rules & 18-Phase CAS Garbage Collection",
        phase: "COMPACTION & 18-PHASE CAS GC",
        color: C.cas,
        activeNodes: ["w0", "w1", "s3_cas_pool", "r0", "r1"],
        activeFlows: ["f_cas_s3pool", "f_readers_s3_relink"],
        cpp: "MergeTreeDataMergerMutator::mergePartsToTemporaryPart() & Cas::Gc::runRegularRound()",
        what: "As more NDJSON files arrive (`202612_1_1_0`, `202612_2_2_0`, ...), ClickHouse assigns a background `MERGE_PARTS` entry in Keeper to merge them into a larger part `202612_1_2_1` (level + 1). Here the **Table Engine** applies its compaction rule (keeping all rows in `ReplicatedMergeTree`, collapsing duplicates in `ReplacingMergeTree`, summing numbers in `SummingMergeTree`, or merging sketches in `AggregatingMergeTree`). In Antalya (`Altinity/ClickHouse#2916`), each replica runs the deterministic merge independently and CAS automatically deduplicates the output blobs by their `XXH3-128` hash! Once old parts (`202612_1_1_0`, `202612_2_2_0`) are dropped (`-1` ref-log record), the elected **18-Phase CAS GC Leader** folds `refs → manifests → blobs`, writes a `blob-intents/` warning, and deletes unreferenced blobs (`Altinity/ClickHouse#2996`).",
        partState: "Merged Part `202612_1_2_1` replaces `202612_1_1_0` and `202612_2_2_0`. Old refs are dropped in each replica's ref-log; once in-degree reaches 0 across all replicas, `CasGc` reclaims the old manifests and blobs.",
        perfHit: "⚠️ Performance Hit #7 (Merge Read/Write Amplification & Why Every Replica Merges): Merging reads and decompresses source `.bin` blobs, re-merges sorted streams, and re-compresses. Waiting 3 hours for a single hash-picked replica (`#2916`) risks stalling the queue if that replica has `SYSTEM STOP MERGES`, so independent merges + CAS blob dedup is the safe production default.",
        latency: "Background async compaction · CAS GC folds every cas_gc_interval_sec (60–300s)",
        metrics: [
          ["Merged Part Name", "202612_1_1_0 + 202612_2_2_0 -> 202612_1_2_1 (level 1)"],
          ["Outdated Part Drop", "1 atomic ref-log -1 record (no file-by-file delete)"],
          ["CAS GC Reachability", "In-degree fold: refs -> manifests -> blobs"],
          ["GC Optimizations (#2996)", "MountTerminalCache + RoundFoldSealCache (5->1 GET)"]
        ]
      }
    ];

    var NODES = {
      s3_ingest:   {x:22,  y:48,  w:196, h:105, color:C.s3raw,  title:"1. Raw Ingest S3",     sub:"s3://ingest-bucket/events/", pill:"NDJSON.ZST", stat:"batch_42.ndjson.zst · batch_43"},
      keeper:      {x:22,  y:186, w:196, h:148, color:C.keeper, title:"2. ClickHouse Keeper", sub:"3-Node Raft Control Plane",  pill:"RAFT :9181", stat:"/s3queue · /blocks · /log · 0 blob locks"},
      w0:          {x:258, y:48,  w:206, h:92,  color:C.writer, title:"3A. writer-0 (Ingest)",sub:"S3Queue Thread + PartWrite", pill:"WRITER-0",   stat:"Claims batch_42 · ServerUUID lease"},
      w1:          {x:258, y:156, w:206, h:78,  color:C.writer, title:"3B. writer-1..N",      sub:"Parallel S3Queue Writers",   pill:"MULTI-WRITER",stat:"Claims batch_43 in parallel"},
      ram_block:   {x:258, y:250, w:206, h:84,  color:C.writer, title:"4. In-Memory Block",   sub:"JSONEachRow -> IColumn[]",   pill:"1.04M ROWS", stat:"Contiguous C++ vectors in RAM"},
      mv_pipe:     {x:502, y:48,  w:216, h:92,  color:C.mv,     title:"5. Materialized View", sub:"PushingToViewsChain",        pill:"SYNC TRIGGER",stat:"Runs SELECT on RAM Block at t=2"},
      part_builder:{x:502, y:158, w:216, h:86,  color:C.writer, title:"6. Part & Granules",   sub:"202612_1_1_0 (8,192 rows/g)",pill:"128 GRANULES",stat:"ORDER BY sort · primary.idx · ZSTD"},
      cas_overlay: {x:502, y:262, w:216, h:72,  color:C.cas,    title:"7. CAS PartWriteTxn",  sub:"Inline <=1MB vs XXH3 Blobs", pill:"4-STEP TXN", stat:"stage -> precommit -> blob -> promote"},
      s3_cas_pool: {x:758, y:48,  w:222, h:286, color:C.cas,    title:"8. Shared S3 CAS Pool",sub:"1.00× Content-Addressed S3", pill:"1× CAS POOL", stat:"Manifests (.zst) + Blobs (+256B) + Refs"},
      r0:          {x:1016,y:48,  w:198, h:92,  color:C.reader, title:"9A. reader-0 (Query)", sub:"CA_RELINK_COOKIE + NVMe",    pill:"READER-0",   stat:"0B relink · 128MB ManifestCache"},
      r1:          {x:1016,y:156, w:198, h:84,  color:C.reader, title:"9B. reader-1..M",      sub:"Horizontal Spot Readers",    pill:"MULTI-READER",stat:"All share 1× S3 blobs + local NVMe"},
      query_out:   {x:1016,y:256, w:198, h:78,  color:C.reader, title:"10. SELECT Execution", sub:"0 Meta GETs · Offset +256",  pill:"RANGED GET", stat:"Inlined idx prune -> Range: 256+off"}
    };

    var FLOWS = [
      {id:"f_s3_w0",            color:C.s3raw,  label:"GET batch_42",       d:"M 218 82 L 258 82"},
      {id:"f_s3_w1",            color:C.s3raw,  label:"GET batch_43",       d:"M 218 122 C 238 122, 238 188, 258 188"},
      {id:"f_w0_zk_claim",      color:C.keeper, label:"claim /processing",  d:"M 258 114 C 235 114, 235 215, 218 215"},
      {id:"f_w1_zk_claim",      color:C.keeper, label:"claim",              d:"M 258 206 L 218 235"},
      {id:"f_w0_ram",           color:C.writer, label:"parse JSON lines",   d:"M 361 140 L 361 250"},
      {id:"f_ram_mv",           color:C.mv,     label:"flush 1.04M Chunk",  d:"M 464 292 C 484 292, 484 94, 502 94"},
      {id:"f_mv_part",          color:C.writer, label:"transformed Block",  d:"M 610 140 L 610 158"},
      {id:"f_part_cas",         color:C.cas,    label:"writeFile() split",  d:"M 610 244 L 610 262"},
      {id:"f_cas_s3pool",       color:C.cas,    label:"①stage ②+1 ③blob ④prom", d:"M 718 298 L 758 240"},
      {id:"f_w0_zk_commit",     color:C.keeper, label:"/blocks + GET_PART", d:"M 258 128 C 236 128, 236 265, 218 265"},
      {id:"f_zk_readers",       color:C.keeper, label:"watch GET_PART",     d:"M 218 318 C 600 368, 900 368, 1016 110"},
      {id:"f_w0_r0_relink",     color:C.reader, label:"CA_RELINK (~8 KiB)", d:"M 464 64 C 720 18, 820 18, 1016 64"},
      {id:"f_w0_r1_relink",     color:C.reader, label:"0 .bin bytes!",      d:"M 464 76 C 720 32, 860 175, 1016 175"},
      {id:"f_readers_s3_relink",color:C.cas,    label:"T1 +1 / T2 mount / T3", d:"M 1016 96 L 980 140"},
      {id:"f_s3_readers_range", color:C.reader, label:"Range: bytes=256+..",d:"M 980 200 L 1016 200"},
      {id:"f_r0_query",         color:C.reader, label:"inlined primary.idx",d:"M 1115 140 L 1115 256"},
      {id:"f_r1_query",         color:C.reader, label:"NVMe SLRU hit",      d:"M 1145 240 L 1145 256"}
    ];

    if (!document.getElementById("ch-cas-lifecycle-style")) {
      var st = document.createElement("style");
      st.id = "ch-cas-lifecycle-style";
      st.textContent =
        ".chdl-shell{margin:1.5rem 0 2.2rem;border:1px solid var(--pn-border,#30363d);border-radius:12px;background:#0b0f17;color:#e6edf3;padding:16px;font-family:ui-sans-serif,-apple-system,\"Segoe UI\",Roboto,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.28)}" +
        ".chdl-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:12px;padding-bottom:12px;border-bottom:1px solid #1e293b}" +
        ".chdl-title{margin:0;font-size:17px;font-weight:700;color:#f8fafc}" +
        ".chdl-sub{font-size:12px;color:#94a3b8;margin-top:3px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}" +
        ".chdl-engwrap{display:flex;flex-direction:column;gap:4px;min-width:290px}" +
        ".chdl-englbl{font-size:10px;text-transform:uppercase;letter-spacing:.6px;color:#94a3b8;font-weight:700}" +
        ".chdl-select{background:#121824;border:1px solid #334155;color:#f8fafc;padding:6px 10px;border-radius:7px;font-size:12px;font-weight:600;cursor:pointer}" +
        ".chdl-tbar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid #1e293b}" +
        ".chdl-steps{display:flex;flex-wrap:wrap;gap:5px}" +
        ".chdl-step{background:#121824;border:1px solid #263248;color:#94a3b8;padding:5px 9px;border-radius:6px;font-size:11.5px;font-weight:700;cursor:pointer;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;transition:all .15s}" +
        ".chdl-step:hover{color:#f8fafc;border-color:#475569}" +
        ".chdl-step.active{color:#0b0f17;background:#38bdf8;border-color:#38bdf8;box-shadow:0 0 10px rgba(56,189,248,.35)}" +
        ".chdl-ctrls{display:flex;gap:6px;align-items:center}" +
        ".chdl-btn{background:#121824;border:1px solid #334155;color:#e2e8f0;padding:5px 10px;border-radius:6px;font-size:11.5px;font-weight:600;cursor:pointer}" +
        ".chdl-btn:hover{background:#1e293b}" +
        ".chdl-btn.play{border-color:#10b981;color:#34d399;background:rgba(16,185,129,.1)}" +
        ".chdl-banner{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin:10px 0;padding:9px 12px;border-radius:8px;background:#121824;border-left:4px solid #38bdf8}" +
        ".chdl-btitle{font-size:14.5px;font-weight:700;color:#f8fafc}" +
        ".chdl-bcpp{font-size:11px;color:#94a3b8;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;margin-top:2px}" +
        ".chdl-blat{font-size:11.5px;font-weight:700;padding:4px 9px;border-radius:6px;background:#1e293b;color:#38bdf8;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}" +
        ".chdl-svgwrap{background:#0f1520;border:1px solid #1e293b;border-radius:10px;padding:6px;overflow-x:auto}" +
        ".chdl-svg{display:block;width:100%;height:auto;min-width:980px}" +
        ".chdl-grid{display:grid;grid-template-columns:1.15fr 1fr;gap:10px;margin-top:10px}" +
        "@media(max-width:920px){.chdl-grid{grid-template-columns:1fr}}" +
        ".chdl-card{background:#121824;border:1px solid #1e293b;border-radius:9px;padding:11px 13px}" +
        ".chdl-card h4{margin:0 0 6px;font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:#94a3b8}" +
        ".chdl-p{font-size:12.5px;line-height:1.5;color:#cbd5e1;margin:0 0 8px}" +
        ".chdl-perf{background:rgba(239,68,68,.09);border:1px solid rgba(239,68,68,.4);border-radius:7px;padding:8px 10px;font-size:12px;line-height:1.45;color:#fecaca;margin-top:8px}" +
        ".chdl-partbox{background:#161f30;border:1px solid #263248;border-radius:7px;padding:8px 10px;font-size:12px;line-height:1.45;color:#e2e8f0;margin-bottom:8px}" +
        ".chdl-engbox{background:rgba(168,85,247,.09);border:1px solid rgba(168,85,247,.38);border-radius:7px;padding:8px 10px;font-size:11.8px;line-height:1.45;color:#e9d5ff}" +
        ".chdl-kvs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-top:8px}" +
        ".chdl-kv{background:#161f30;border:1px solid #263248;border-radius:6px;padding:5px 8px}" +
        ".chdl-kvk{font-size:9.5px;text-transform:uppercase;color:#94a3b8}" +
        ".chdl-kvv{font-size:11px;font-weight:700;color:#f8fafc;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;margin-top:2px}";
      document.head.appendChild(st);
    }

    var stepButtonsHtml = STEPS.map(function (s, idx) {
      return '<button type="button" class="chdl-step' + (idx === 0 ? " active" : "") + '" data-idx="' + idx + '">' + s.t + "</button>";
    }).join("");

    var engineOptionsHtml = Object.keys(ENGINES).map(function (k) {
      return '<option value="' + k + '">' + ENGINES[k].label + "</option>";
    }).join("");

    mount.innerHTML =
      '<div class="chdl-shell">' +
        '<div class="chdl-head">' +
          '<div>' +
            '<div class="chdl-title">Interactive D3 Timeline (t=0 → t=9): Lifecycle of an S3Queue NDJSON Insert in Altinity ClickHouse (CAS)</div>' +
            '<div class="chdl-sub">Click any t=0..t=9 timestamp, press Auto-Play, or switch MergeTree Engine types to inspect parts, granules, MVs, Keeper &amp; latency hits</div>' +
          '</div>' +
          '<div class="chdl-engwrap">' +
            '<label class="chdl-englbl" for="chdl-eng-select">Target Table Engine (Shapes t=2, t=3 &amp; t=9):</label>' +
            '<select id="chdl-eng-select" class="chdl-select">' + engineOptionsHtml + "</select>" +
          "</div>" +
        "</div>" +
        '<div class="chdl-tbar">' +
          '<div class="chdl-steps">' + stepButtonsHtml + "</div>" +
          '<div class="chdl-ctrls">' +
            '<button type="button" class="chdl-btn" id="chdl-prev">◀ Prev</button>' +
            '<button type="button" class="chdl-btn play" id="chdl-play">▶ Auto-Play</button>' +
            '<button type="button" class="chdl-btn" id="chdl-next">Next ▶</button>' +
          "</div>" +
        "</div>" +
        '<div class="chdl-banner" id="chdl-banner">' +
          '<div>' +
            '<div class="chdl-btitle" id="chdl-btitle"></div>' +
            '<div class="chdl-bcpp" id="chdl-bcpp"></div>' +
          "</div>" +
          '<div class="chdl-blat" id="chdl-blat"></div>' +
        "</div>" +
        '<div class="chdl-svgwrap"><svg class="chdl-svg" viewBox="0 0 1236 380"></svg></div>' +
        '<div class="chdl-grid">' +
          '<div class="chdl-card">' +
            '<h4>What Happens at This Timestamp &amp; Where Performance Hits</h4>' +
            '<p class="chdl-p" id="chdl-what"></p>' +
            '<div class="chdl-perf" id="chdl-perf"></div>' +
            '<div class="chdl-kvs" id="chdl-kvs"></div>' +
          "</div>" +
          '<div class="chdl-card">' +
            '<h4>What Does the Data Part Look Like Right Now? + Engine Behavior</h4>' +
            '<div class="chdl-partbox" id="chdl-part"></div>' +
            '<div class="chdl-engbox" id="chdl-engbox"></div>' +
          "</div>" +
        "</div>" +
      "</div>";

    var svg = d3.select(mount).select("svg.chdl-svg");
    var defs = svg.append("defs");

    ["s3raw", "writer", "mv", "cas", "keeper", "reader"].forEach(function (k) {
      defs
        .append("marker")
        .attr("id", "chdl-arr-" + k)
        .attr("viewBox", "0 0 10 10")
        .attr("refX", 8)
        .attr("refY", 5)
        .attr("markerWidth", 6)
        .attr("markerHeight", 6)
        .attr("orient", "auto")
        .append("path")
        .attr("d", "M 0 1 L 9 5 L 0 9 z")
        .attr("fill", C[k]);
    });

    // Background column headers
    var colBands = [
      {x:12,  w:216, label:"INGEST S3 & KEEPER QUORUM", color:C.keeper},
      {x:246, w:230, label:"MULTI-WRITER FLEET (writer-0..N)", color:C.writer},
      {x:490, w:240, label:"MV TRIGGER, PART & CAS TXN", color:C.mv},
      {x:746, w:246, label:"SHARED 1× S3 CAS POOL", color:C.cas},
      {x:1004,w:220, label:"MULTI-READER FLEET (reader-0..M)", color:C.reader}
    ];

    var bgG = svg.append("g");
    colBands.forEach(function (b) {
      bgG
        .append("rect")
        .attr("x", b.x)
        .attr("y", 10)
        .attr("width", b.w)
        .attr("height", 356)
        .attr("rx", 10)
        .attr("fill", "#111827")
        .attr("stroke", b.color)
        .attr("stroke-opacity", 0.32)
        .attr("stroke-width", 1.2);
      bgG
        .append("text")
        .attr("x", b.x + b.w / 2)
        .attr("y", 29)
        .attr("text-anchor", "middle")
        .attr("fill", b.color)
        .attr("font-size", 10)
        .attr("font-weight", 700)
        .text(b.label);
    });

    // Draw S3 CAS Pool sub-items inside s3_cas_pool node
    var flowG = svg.append("g");
    var packetG = svg.append("g");
    var nodeG = svg.append("g");

    var flowEls = {};
    FLOWS.forEach(function (f) {
      var g = flowG.append("g").attr("class", "chdl-flow-item");
      var p = g
        .append("path")
        .attr("d", f.d)
        .attr("fill", "none")
        .attr("stroke", f.color)
        .attr("stroke-width", 2.2)
        .attr("stroke-dasharray", "5,4");
      var len = p.node().getTotalLength();
      var mid = p.node().getPointAtLength(len * 0.52);
      var lbl = g
        .append("text")
        .attr("x", mid.x)
        .attr("y", mid.y - 5)
        .attr("text-anchor", "middle")
        .attr("fill", "#e2e8f0")
        .attr("font-size", 9.5)
        .attr("font-weight", 700)
        .attr("font-family", "ui-monospace,SFMono-Regular,Menlo,monospace")
        .text(f.label);
      flowEls[f.id] = {g: g, path: p, len: len, color: f.color, lbl: lbl};
    });

    var nodeEls = {};
    Object.keys(NODES).forEach(function (id) {
      var n = NODES[id];
      var g = nodeG
        .append("g")
        .attr("transform", "translate(" + n.x + "," + n.y + ")")
        .style("cursor", "pointer");

      var rect = g
        .append("rect")
        .attr("width", n.w)
        .attr("height", n.h)
        .attr("rx", 8)
        .attr("fill", "#151e2e")
        .attr("stroke", n.color)
        .attr("stroke-width", 1.8);

      g.append("rect")
        .attr("x", n.w - 78)
        .attr("y", 7)
        .attr("width", 70)
        .attr("height", 16)
        .attr("rx", 4)
        .attr("fill", n.color)
        .attr("fill-opacity", 0.2);

      g.append("text")
        .attr("x", n.w - 43)
        .attr("y", 18)
        .attr("text-anchor", "middle")
        .attr("fill", n.color)
        .attr("font-size", 8.5)
        .attr("font-weight", 700)
        .attr("font-family", "ui-monospace,SFMono-Regular,Menlo,monospace")
        .text(n.pill);

      g.append("text")
        .attr("x", 10)
        .attr("y", 20)
        .attr("fill", "#f8fafc")
        .attr("font-size", 11.5)
        .attr("font-weight", 700)
        .text(n.title);

      g.append("text")
        .attr("x", 10)
        .attr("y", 37)
        .attr("fill", "#94a3b8")
        .attr("font-size", 10)
        .text(n.sub);

      g.append("text")
        .attr("x", 10)
        .attr("y", 55)
        .attr("fill", "#cbd5e1")
        .attr("font-size", 9.5)
        .attr("font-family", "ui-monospace,SFMono-Regular,Menlo,monospace")
        .text(n.stat);

      if (id === "s3_cas_pool") {
        var subBoxes = [
          {y:72,  t:"① cas_part_manifest (.zst)", s:"Sorted BlobRefs + INLINED files (<=1MB)", c:"#c084fc"},
          {y:126, t:"② cas_ref_log (_log/*.zst)", s:"Part 202612_1_1_0 -> Precommit (+1) -> Committed", c:"#34d399"},
          {y:180, t:"③ cas_blob (blobs/xxh3/a1/...)", s:"[256B JSON Header] + [Raw ZSTD .bin @ +256]", c:"#f472b6"},
          {y:234, t:"④ Mount Lease & 18-Phase GC", s:"gc/server-roots/<srid>/mount (ServerUUID)", c:"#38bdf8"}
        ];
        subBoxes.forEach(function (sb) {
          g.append("rect")
            .attr("x", 10)
            .attr("y", sb.y)
            .attr("width", n.w - 20)
            .attr("height", 44)
            .attr("rx", 6)
            .attr("fill", "#0b111d")
            .attr("stroke", sb.c)
            .attr("stroke-opacity", 0.55);
          g.append("text")
            .attr("x", 18)
            .attr("y", sb.y + 17)
            .attr("fill", sb.c)
            .attr("font-size", 10)
            .attr("font-weight", 700)
            .text(sb.t);
          g.append("text")
            .attr("x", 18)
            .attr("y", sb.y + 33)
            .attr("fill", "#94a3b8")
            .attr("font-size", 9)
            .attr("font-family", "ui-monospace,SFMono-Regular,Menlo,monospace")
            .text(sb.s);
        });
      }

      if (id === "keeper") {
        var zkLines = [
          "• /s3queue/processing -> /processed",
          "• /blocks/<dedup_hash> (idempotent)",
          "• /block_numbers/202612 -> 1_1_0",
          "• /replicas/writer-0/parts/202612_1_1_0",
          "• /log/log-0001: GET_PART 202612_1_1_0"
        ];
        zkLines.forEach(function (line, i) {
          g.append("text")
            .attr("x", 10)
            .attr("y", 74 + i * 14)
            .attr("fill", "#6ee7b7")
            .attr("font-size", 9)
            .attr("font-family", "ui-monospace,SFMono-Regular,Menlo,monospace")
            .text(line);
        });
      }

      nodeEls[id] = {g: g, rect: rect, data: n};
    });

    var currentIdx = 0;
    var currentEngine = "ReplicatedMergeTree";
    var autoTimer = null;

    function renderStep() {
      var s = STEPS[currentIdx];
      var eng = ENGINES[currentEngine];

      d3.select(mount).selectAll(".chdl-step").classed("active", function (_, i) {
        return i === currentIdx;
      });

      d3.select("#chdl-banner").style("border-left-color", s.color);
      d3.select("#chdl-btitle").text(s.title);
      d3.select("#chdl-bcpp").text("C++ Path: " + s.cpp);
      d3.select("#chdl-blat").text("Latency: " + s.latency);
      d3.select("#chdl-what").html(s.what);
      d3.select("#chdl-perf").html(s.perfHit);
      d3.select("#chdl-part").html("<b>Part &amp; Storage State at " + s.t + ":</b><br/>" + s.partState);
      d3.select("#chdl-engbox").html(
        "<b>How <code>" + currentEngine + "</code> Shapes the Data Lifecycle:</b><br/>" +
        "• <b>Part Semantics:</b> " + eng.partNote + "<br/>" +
        "• <b>Materialized View Interaction (t=2):</b> " + eng.mvRole + "<br/>" +
        "• <b>Compaction &amp; CAS Behaviour (t=9):</b> " + eng.mergeRule
      );

      var kvHtml = s.metrics.map(function (m) {
        return '<div class="chdl-kv"><div class="chdl-kvk">' + m[0] + '</div><div class="chdl-kvv">' + m[1] + "</div></div>";
      }).join("");
      d3.select("#chdl-kvs").html(kvHtml);

      Object.keys(nodeEls).forEach(function (id) {
        var active = s.activeNodes.indexOf(id) !== -1;
        nodeEls[id].g
          .transition()
          .duration(220)
          .style("opacity", active ? 1.0 : 0.25);
        nodeEls[id].rect
          .attr("stroke-width", active ? 2.6 : 1.2)
          .attr("fill", active ? "#192438" : "#111827");
      });

      Object.keys(flowEls).forEach(function (fid) {
        var active = s.activeFlows.indexOf(fid) !== -1;
        flowEls[fid].g
          .transition()
          .duration(220)
          .style("opacity", active ? 1.0 : 0.12);
        flowEls[fid].path.attr("stroke-width", active ? 2.8 : 1.4);
      });
    }

    // Continuous packet animation along active flows of the current step
    var packets = [];
    FLOWS.forEach(function (f) {
      packets.push({fid: f.id, offset: 0.0, speed: 0.009});
      packets.push({fid: f.id, offset: 0.5, speed: 0.009});
    });

    var packetCircles = packetG
      .selectAll("circle")
      .data(packets)
      .enter()
      .append("circle")
      .attr("r", 4.5);

    d3.timer(function () {
      var s = STEPS[currentIdx];
      packetCircles.each(function (p) {
        var active = s.activeFlows.indexOf(p.fid) !== -1;
        var el = d3.select(this);
        if (!active) {
          el.attr("opacity", 0);
          return;
        }
        p.offset = (p.offset + p.speed) % 1.0;
        var fe = flowEls[p.fid];
        var pt = fe.path.node().getPointAtLength(fe.len * p.offset);
        el.attr("cx", pt.x)
          .attr("cy", pt.y)
          .attr("fill", fe.color)
          .attr("opacity", 0.95);
      });
    });

    d3.select(mount)
      .selectAll(".chdl-step")
      .on("click", function () {
        stopAuto();
        currentIdx = +this.getAttribute("data-idx");
        renderStep();
      });

    d3.select("#chdl-prev").on("click", function () {
      stopAuto();
      currentIdx = (currentIdx - 1 + STEPS.length) % STEPS.length;
      renderStep();
    });

    d3.select("#chdl-next").on("click", function () {
      stopAuto();
      currentIdx = (currentIdx + 1) % STEPS.length;
      renderStep();
    });

    function stopAuto() {
      if (autoTimer) {
        clearInterval(autoTimer);
        autoTimer = null;
        d3.select("#chdl-play").text("▶ Auto-Play");
      }
    }

    d3.select("#chdl-play").on("click", function () {
      if (autoTimer) {
        stopAuto();
      } else {
        d3.select("#chdl-play").text("⏸ Pause");
        autoTimer = setInterval(function () {
          currentIdx = (currentIdx + 1) % STEPS.length;
          renderStep();
        }, 4200);
      }
    });

    d3.select("#chdl-eng-select").on("change", function () {
      currentEngine = this.value;
      renderStep();
    });

    renderStep();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
