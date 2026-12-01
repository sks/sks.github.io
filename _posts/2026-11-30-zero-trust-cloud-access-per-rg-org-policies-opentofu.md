---
layout: post
title: "Why 'Demoting to Read-Only' Is Not Zero Trust: Designing Workload-Scoped Cloud Access in OpenTofu"
date: 2026-11-30 11:00:00 -0800
mermaid: true
description: "Granting engineers account-wide or subscription-wide 'Read-Only' access still leaves lateral discovery, state files, and unhardened regions wide open. Here is how to design workload-scoped access boundaries, decouple identity administration from data-plane roles, and enforce regional account defaults declaratively in OpenTofu."
image: /assets/images/diagrams/go-agents/zero-trust-multicloud-rbac-org-policies.svg
tags: [opentofu, terraform, iam, zero-trust, security, platform-engineering, devsecops]
permalink: /blog/zero-trust-cloud-access-per-rg-org-policies-opentofu/
faqs:
  - question: "Why is account-wide or subscription-wide 'Read-Only' a security risk if it cannot modify resources?"
    answer: "In multi-team cloud environments, broad read-only roles allow any compromised developer token to enumerate unrelated workloads, network topologies, and deployment histories—and in many cloud providers, managed 'ReadOnly' policies also include object-storage read permissions that expose Terraform state files. Scoping human access to specific workload boundaries (such as individual resource groups or tagged prefixes) enforces true need-to-know isolation."
  - question: "How do you separate user identity administration from cloud data-plane access?"
    answer: "Assign directory-level identity roles (such as inviting users or managing groups) in a dedicated identity module while keeping root account or subscription data-plane admin lists empty. An identity administrator can onboard users and manage MFA without holding permissions to read or modify production databases, object buckets, or Kubernetes clusters."
  - question: "How should automated access reconcilers handle read-only resource locks?"
    answer: "Production resource containers often carry deletion or read-only management locks to prevent accidental infrastructure destruction. Because cloud APIs treat role-assignment creation and deletion as write operations on the scope, an automated RBAC reconciler should check for active scope locks first and skip locked scopes cleanly rather than failing the CI pipeline."
  - question: "Why must cloud account security baselines be applied across all enabled regions rather than just the primary workload region?"
    answer: "Many cloud security settings—such as default disk encryption, public snapshot-sharing blocks, and instance metadata service (IMDSv2) requirements—are regional APIs rather than global account flags. Hardening your primary region while leaving unused default regions unconfigured allows a compromised principal or misconfigured script to launch unhardened resources in a secondary region."
---

When an engineering organization decides to tighten cloud access, the most common proposal is:

> *"Keep a small group of platform engineers as admins, and demote everyone else to Read-Only."*

That sounds reasonable on paper. In practice, **"broad read-only" is not zero trust—it is universal reconnaissance.**

1. **Managed `ReadOnly` roles frequently include data-plane reads:** As covered in [our guide to OIDC and Terraform state security](/blog/github-actions-oidc-job-workflow-ref-terraform-state-blast-radius/), managed read-only policies often include object-storage read permissions (`s3:GetObject`), allowing any "read-only" principal to download plaintext `.tfstate` files.
2. **Root-level readers break workload isolation:** Granting human users read access at the top-level subscription or account scope lets every developer token enumerate isolated compliance environments, network rules, and secret inventories across unrelated teams.
3. **Single-region hardening leaves secondary regions at factory defaults:** Many baseline controls (disk encryption defaults, snapshot-sharing blocks, and instance metadata requirements) are regional APIs. Hardening only your primary deployment region leaves every other enabled region in the account at factory defaults.

Here is a generic OpenTofu reference pattern for replacing broad "read-only" roles with **workload-scoped access boundaries, decoupled identity administration, and all-region account baselines**.

**Key takeaways**

- **Keep root account and subscription human lists empty (`admins = []`, `readers = []`).** Grant human access at the individual workload or resource-group boundary based on actual operational ownership, and keep machine/workload identities separate.
- **Decouple directory administration from data-plane RBAC.** Onboarding users in your identity provider should never require holding `Owner` or `Admin` permissions on production cloud resources.
- **Enforce preventive guardrails at the organization root.** Disable static workload key creation, enforce public-access prevention on object storage by default, and restrict control-plane network endpoints to verified caller CIDRs.
- **Apply regional account defaults across every enabled region.** Manage default disk encryption, public snapshot blocks, and IMDSv2 requirements declaratively across all enabled regions in the account.
{: .key-takeaways}

---

![Workload-Scoped Zero-Trust Cloud Access and Preventive Guardrails in OpenTofu](/assets/images/diagrams/go-agents/zero-trust-multicloud-rbac-org-policies.svg)

---

## Pillar 1: Workload-Scoped RBAC Instead of Root-Level `Reader`

In many cloud setups, access starts at the root subscription or project level: engineers are added as root `Contributor` or root `Reader`, and permissions inherit downward into every workload container.

That inheritance model breaks as soon as an account hosts distinct trust domains—for example, a regulated production enclave (`payments-prod`), a shared Infrastructure-as-Code state container (`iac-state`), and a development sandbox (`analytics-dev`). A developer working in `analytics-dev` has no need to enumerate resources inside `payments-prod` or `iac-state`.

A clean OpenTofu layout separates access into four declarative concerns:

```hcl
# 1. Root scope — zero human principals at the subscription/account root
locals {
  root_human_admins  = []
  root_human_readers = []
}

# 2. Workload-container scope — explicit need-to-know assignments per boundary
locals {
  workload_access = {
    "payments-prod" = {
      owners         = ["alice", "bob"]
      cluster_admins = ["alice", "bob"]
    }
    "iac-state" = {
      readers            = ["carol", "bob"]
      state_contributors = ["alice"]
    }
    "analytics-dev" = {
      owners = ["alice", "carol"]
    }
  }
}
```

### Three Operational Rules for Smooth RBAC Convergence

1. **Separate Identity Directory Roles from Resource Data Planes:** Someone still needs to invite users and reset MFA in the identity directory. Assign directory-level user-management roles in a separate module while keeping `root_human_admins = []`, so identity administrators can manage user accounts without holding permissions on production databases or storage.
2. **Filter Automated Drift Reconcilers by Principal Type:** If you run an automated reconciliation script to prune unmanaged role assignments at the root scope, filter strictly by **human user principals** (`principalType == "User"`), leaving workload service identities and managed platform controllers untouched.
3. **Respect Read-Only Resource Locks:** Production resource containers often carry a `ReadOnly` management lock to prevent accidental modifications. Because cloud APIs treat role-assignment changes as write operations on that container, pre-check active locks and skip `ReadOnly`-locked containers cleanly rather than failing the deployment pipeline.

---

## Pillar 2: Organization-Level Preventive Policies

Workload-level RBAC controls *who* can touch a resource container, but **Organization Policies** at the root control *what kinds of dangerous configurations are impossible to create* even by a project admin in a sandbox:

| Preventive Policy Category | What It Blocks Across Every Account / Project |
|---|---|
| **No Static Workload Keys** | Blocks minting or uploading long-lived downloadable service-account keys, forcing federated OIDC or workload identity. |
| **Storage Public Access Prevention** | Enforces private-by-default object storage and uniform IAM evaluation (disabling legacy per-object ACLs) on every bucket. |
| **No Default Broad Grants** | Stops newly created compute service identities from automatically receiving broad editor permissions. |
| **Mandatory Audit Logging** | Prevents any project owner from exempting principals from control-plane or data-read audit logs. |
| **Private Control Planes & Managed Bastions** | Restricts managed database public IPs, requires IAM-backed SSH login, and locks Kubernetes API control planes to verified caller CIDRs. |

---

## Pillar 3: Closing the "Unused Region" Baseline Gap

One of the easiest traps in cloud security is **regional API locality**.

Teams typically deploy workloads into one or two primary regions, configure default disk encryption and metadata protections in their primary OpenTofu provider block, and assume the account is secure.

However, most cloud accounts have a dozen or more commercial regions enabled by default. Because settings like **default block-storage encryption**, **public snapshot-sharing blocks**, **public machine-image blocks**, and **instance metadata token enforcement (`IMDSv2`)** are regional APIs, every unconfigured region remains at factory defaults.

An attacker who compromises a role in your primary region can copy a snapshot to an unhardened secondary region to share it externally, or spin up compute instances in an unused region where `IMDSv1` is still permitted.

### The Multi-Region Baseline Pattern in OpenTofu

Package your regional account defaults into a tiny, zero-dependency module and apply it across every enabled region in the account:

```hcl
resource "aws_ebs_encryption_by_default" "this" {
  enabled = true
}

resource "aws_ebs_snapshot_block_public_access" "this" {
  state = "block-all-sharing"
}

resource "aws_ec2_image_block_public_access" "this" {
  state = "block-new-sharing"
}

resource "aws_ec2_instance_metadata_defaults" "this" {
  http_tokens                 = "required" # Require IMDSv2 session tokens by default
  http_put_response_hop_limit = 1          # Prevent container-to-host metadata forwarding
}
```

---

## Convergence Without ClickOps: Split Plan and Apply Pipelines

```mermaid
flowchart LR
    PR["Pull Request Opened<br/>(Access Change in OpenTofu)"] --> P1["1. Read-Only OIDC Plan Role<br/>Runs: tofu plan -lock=false"]
    P1 --> REV["2. CODEOWNERS Review +<br/>Static Workflow Gate"]
    REV --> MRG["Merge to main"]
    MRG --> APP["3. Protected Environment Apply Role<br/>Converges RBAC & Org Guardrails"]
    style P1 fill:#f4f8fc,stroke:#1e4e68,stroke-width:1.6px
    style APP fill:#e8f3ee,stroke:#1f6f50,stroke-width:1.8px
```

When you replace "demote everyone to broad Read-Only" with **empty root human lists**, **workload-scoped RBAC**, **organization-wide preventive policies**, and **all-region defaults** converged via protected OIDC pipelines, least privilege becomes a deterministic property of your codebase.
