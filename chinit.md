---
layout: page
title: "chinit: Open-Source ClickHouse Bootstrapper for Cloud VMs"
seo_title: "chinit: ClickHouse on Cloud VMs Without Kubernetes"
permalink: /chinit/
description: "chinit is an Apache-2.0 Go binary that boots AWS EC2 and Azure VMs into self-healing ClickHouse cluster members in 2–3 minutes, without Kubernetes. What it does, when to use it, and where to start."
faqs:
  - question: "What is chinit?"
    answer: "chinit (short for ClickHouse init) is a free, open-source (Apache-2.0) Go binary that turns a fresh AWS EC2 or Azure virtual machine into a working, self-healing ClickHouse cluster member in about 2 to 3 minutes. It ships with AWS and Azure Terraform modules and Packer image templates, and replaces fragile cloud-init bash scripts."
  - question: "Where is the chinit source code and documentation?"
    answer: "The source is at github.com/stackgenhq/chinit and the documentation, including a quickstart, is at stackgenhq.github.io/chinit."
  - question: "Is chinit a replacement for clickhouse-operator?"
    answer: "It is an alternative for teams that run ClickHouse on plain VMs. chinit embeds the configuration generator and schema-sync packages from the Altinity clickhouse-operator inside its binary, so you keep the operator's proven config logic without running Kubernetes. If you already run a shared Kubernetes platform, need multi-shard write clusters, or run on GCP or bare metal, stay with clickhouse-operator."
  - question: "Which clouds does chinit support?"
    answer: "AWS EC2 and Azure VMs (including Auto Scaling Groups and VM Scale Sets)."
---

**[`chinit`](https://github.com/stackgenhq/chinit)** (short for *ClickHouse init*) is an open-source, Apache-2.0 Go binary that boots a plain cloud VM into a healthy, self-healing ClickHouse cluster member in **2–3 minutes**, with no Kubernetes cluster. It ships with ready-to-run **AWS EC2** and **Azure VMSS** Terraform modules and Packer image templates.

- **Source:** [github.com/stackgenhq/chinit](https://github.com/stackgenhq/chinit)
- **Docs and quickstart:** [stackgenhq.github.io/chinit](https://stackgenhq.github.io/chinit/)
- **Announcement:** [Meet chinit: Running ClickHouse on Plain Cloud VMs Without Missing Kubernetes](/blog/announcing-chinit-clickhouse-vms-vs-operator/)

## What it does

- **Stable replica identity** through Spot and Auto Scaling churn, using leases instead of hostnames ([how lease identity works](/blog/chinit-lease-identity-ephemeral-fleet/)).
- **Operator-grade config without Kubernetes:** embeds the Altinity `clickhouse-operator` XML and schema rendering in-process ([building it from the Altinity source](/blog/clickhouse-operate-without-kubernetes/)).
- **Safe disk layout:** keeps table metadata on persistent EBS, never on disposable local NVMe, and stripes local NVMe drives for the S3 cache ([the disk-label guard](/blog/gravitron-nvme-enumeration-boot-disk-guard/)).
- **Grows full disks online** ([effective disk headroom](/blog/clickhouse-effective-disk-headroom-self-healing/)).
- **Drains Spot readers** before termination ([Spot readers and stable identity](/blog/clickhouse-spot-readers-stable-identity/)).
- **Supports standard `ReplicatedMergeTree` and 1× S3 content-addressed storage (CAS)** ([CAS cost math](/blog/clickhouse-cas-cost-math-s3-deduplication/)).

It was built for, and run at, **30–100 TB/day** of log ingest.

## When to use it, and when not to

**Good fit:** SaaS teams shipping bring-your-own-cloud (BYOC) data planes into customer accounts; observability and security teams ingesting tens of terabytes a day; Terraform-first teams on VMs who want to retire long bash boot scripts. It also gives ClickHouse all of a VM's RAM instead of reserving 10–15% for Kubernetes agents.

**Stay with `clickhouse-operator`** if you already run a shared Kubernetes platform, want to pack many small databases onto shared nodes, need multi-shard write clusters, or run on GCP or bare metal.

The full comparison is in the [announcement post](/blog/announcing-chinit-clickhouse-vms-vs-operator/).

## Read more

- [One Binary to Bootstrap a Node: Why chinit Replaced 3,600 Lines of Bash](/blog/chinit-one-binary-node-bootstrap/)
- [From an Empty EC2 Box to a Cluster Member: a step-by-step bootstrap walkthrough](/blog/clickhouse-aws-bootstrap-chinit-walkthrough/)
- [Adopting the pattern: a migration guide](/blog/chinit-adopt-pattern-fleet/)
- [Auditing chinit for Azure portability](/blog/chinit-azure-portability-audit/)
- [ClickHouse on AWS starter pack](/start/clickhouse-aws/) and the full [ClickHouse on AWS series](/series/clickhouse-on-aws/)
