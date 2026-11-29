---
layout: page
title: "ClickHouse on AWS: Self-Managed from First Principles"
nav_title: Series
permalink: /series/clickhouse-on-aws/
description: "Self-managed ClickHouse on AWS for engineers starting from first principles: MergeTree internals, engine choices, cluster topology, S3 storage, spot readers, operations, and cost — with the numbers and failure stories behind each choice."
faqs:
  - question: "Who is this ClickHouse series for?"
    answer: "Engineers starting with ClickHouse on AWS — no prior ClickHouse knowledge assumed. Each post defines its terms, uses real numbers from a production log analytics cluster, and links the official docs it builds on."
  - question: "Do I need ClickHouse Cloud to follow along?"
    answer: "No. The series is self-managed from first principles: ReplicatedMergeTree, ClickHouse Keeper, and S3 storage policies on EC2. Post 2 explains what ClickHouse Cloud's SharedMergeTree gives you and when buying it wins."
  - question: "Why EC2 instead of Kubernetes for ClickHouse?"
    answer: "For a small stateful fleet, stable identity under spot churn, Keeper raft discipline, S3-tiered storage, and not paying the cluster tax beat the Altinity operator's conveniences. The final post walks the data flows and the honest reversal condition — if you already run a large EKS fleet, the calculus flips."
  - question: "What is the chinit arc?"
    answer: "A six-post arc culminating in the Apache-2.0 open-source release of chinit (https://github.com/stackgenhq/chinit, docs at https://stackgenhq.github.io/chinit/): why one Go binary replaced 3,600 lines of bash (declarative spec, retry policies, state file), why its companion CLI dissolved into in-process typed operations, the lease-based identity protocol that lets stateful replicas live in a horizontal scaling group, a staged migration guide, the Azure portability audit, and an unbiased head-to-head comparison of chinit on cloud VMs versus clickhouse-operator on Kubernetes."
  - question: "What is the CAS arc?"
    answer: "Six posts on zero-copy for S3-backed ClickHouse: why upstream zero-copy replication was deprecated and the CAS object model that replaced it (content-hashed blobs, manifests, ref logs, leases, an 18-phase GC), a hands-on staging walkthrough, the failure modes and blast radius, the exact 30 TB/day cost math, a side-by-side three-generation comparison of non-CAS vs. source-tuned CAS (`chinit v0.2.7+`, exact 36-byte deterministic UUIDs, `Code: 48` / `Code: 246` / `Code: 234` lessons), and an interactive 100 TB/day Spot + NVMe cache + CAS flow simulation. CAS is experimental — the arc says so throughout."
  - question: "What is the self-healing arc?"
    answer: "Three posts from a single incident day: a Keeper liveness push lost in a bash-to-Go port that left the keeper-down alarm blind for three days (and the missing-data semantics that hid it), a per-host scale-in alarm that terminated its own metric source and re-killed every scale-out, and the gap between df and ClickHouse's keep_free_space-aware disk view that stalled merges at 1,800+ parts — each with the automated fix: a restored heartbeat push, an aggregate ASG alarm, and a job that grows EBS volumes + ext4 online before parts hit the insert hard-reject."
---

This series explains the **ClickHouse cluster** behind a log analytics platform I run—self-managed on AWS, starting from first principles. It's written for junior engineers: every term is defined at first use, and every claim carries a number or a link to the official docs. It records not just what we chose but what broke—a $1,700/month EBS leak, a spot-identity race, and deprecated zero-copy replication. Numbers come from a production log analytics cluster; what transfers to your setup is usually the measurement, not our answer.

<aside class="pn-context-callout pn-chinit-callout" aria-label="Open-source chinit lifecycle manager">
  <p><strong>Want to self-host ClickHouse at scale on cloud VMs without data loss?</strong> We open-sourced the operational engine built across this series as <strong><a href="https://github.com/stackgenhq/chinit"><code>stackgenhq/chinit</code></a></strong> (Apache-2.0 · docs &amp; quickstart at <strong><a href="https://stackgenhq.github.io/chinit/">stackgenhq.github.io/chinit</a></strong>). It packages stable Spot/ASG replica lease identities, in-process Altinity operator XML/DDL rendering without Kubernetes, local NVMe S3 caching with EBS metadata guards, online disk autoscaling, graceful Spot draining, and optional <code>1×</code> S3 CAS deduplication into one static Go binary + Packer golden images + AWS/Azure Terraform modules.</p>
</aside>

## Start with a pack

| Pack | For |
|------|-----|
| [ClickHouse on AWS starter pack](/start/clickhouse-aws/) | The full series in reading order with one-line takeaways |

## Topic hubs

Dive by theme:

- [ClickHouse on AWS](/topics/clickhouse-aws/) — all posts by topic

{% assign series_name = "ClickHouse on AWS: Self-Managed from First Principles" %}
{% assign series_search_placeholder = "Try “S3”, “Keeper”, or “spot”…" %}
{% include series-archive.html series_name=series_name search_placeholder=series_search_placeholder %}

## More on this site

Standalone engineering notes are listed on the [series index](/series/#standalone-production-notes).

{% include subscribe.html %}
