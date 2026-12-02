---
layout: post
title: "You Vibe-Coded the AWS Calls — Do You Know What IAM Permissions You Actually Need?"
date: 2026-07-05 11:00:00 -0700
description: "Why adding new AWS, GCP, or Azure SDK calls produces zero go.mod or requirements.txt diff and passes mocked tests—only to fail with AccessDenied in staging. How to use Code Context Engine (CCE) as git diff for Cloud API calls and a cold-path safety check before pruning IAM roles."
image: /assets/images/og-governance.png
tags: [cce, aws, iam, security, devops, ai-coding, go, github-actions]
---

You asked the editor or coding agent to "sync Kubernetes services to Route 53" or "fetch the partner signing key before uploading the batch." It wrote the Go or Python code. Unit tests mock the cloud client and pass. `go.mod` and `requirements.txt` didn't change because the AWS SDK was already installed. The pull request (PR) looks clean.

Then the deploy hits staging and crashes with `AccessDenied`. Under deadline pressure, someone slaps `route53:*` or `secretsmanager:*` onto the workload's Identity and Access Management (IAM) role just to unblock the release.

**CCE ([Code Context Engine](https://appcd-dev.github.io/cce/))** is an open-source static-analysis command-line interface (CLI) and [GitHub Action (`stackgenhq/cce-action@v1`)](https://github.com/marketplace/actions/stackgen-cce-scan) that parses Go, Python, Java, and JavaScript with [tree-sitter](https://tree-sitter.github.io/) and answers one question in a few seconds:

> *Which cloud application programming interface (API) operations does this code actually call, at which `file:line`, and what did this pull request add or remove?*

This guide covers what CCE genuinely solves, what static analysis **cannot** do (and shouldn't pretend to do), how to run it locally and in GitHub Actions, and a worked walkthrough on [`kubernetes-sigs/external-dns`](https://github.com/kubernetes-sigs/external-dns).

> **New to IAM, Kubernetes RBAC, or SBOMs?** Start with our interactive collapsible primer: **[From First Cloud Call to Least Privilege: An Interactive Step-by-Step Primer on CCE & E-SBOMs](/blog/cce-primer-cloud-permissions-from-code-step-by-step/)**.

**On this page:** [The two real problems CCE solves](#what-cce-solves) · [Honest boundaries: what CCE is not](#what-cce-is-not) · [Concepts](#core-concepts) · [Install](#install) · [CLI cheat sheet](#cli-cheat-sheet) · [Worked example: external-dns](#worked-example-external-dns) · [Custom lenses & SHA-256 pinning](#enterprise-lenses-and-catalogs) · [GitHub Actions (`stackgenhq/cce-action@v1`)](#github-actions) · [Reading the output](#reading-the-output) · [Resources](#resources)

---

## What CCE solves

Strip away compliance buzzwords. Between **package scanners** (Dependabot, Syft, Trivy) and **runtime logs** (AWS CloudTrail, Cloud Infrastructure Entitlement Management / CIEM), there are two practical blind spots that cause real outages and real privilege creep:

### 1. `git diff` for Cloud API calls on Pull Requests (before `AccessDenied` hits staging)

Almost every cloud service already has `aws-sdk-go-v2`, `boto3`, `@azure/storage-blob`, or `google-cloud-storage` in its dependency manifest.
- When a developer or artificial intelligence (AI) coding agent adds `secretsmanager.get_secret_value()` or `sts.assume_role()`, **dependency scanners and package Software Bills of Materials (SBOMs) report zero diff**.
- **Unit tests mock the SDK client and pass.**
- CCE diffs the abstract syntax tree (AST) between the PR base and head revisions and posts a sticky PR comment (`Cloud API surface changed: +2 / −0` with exact `file:line` receipts) so you update your Terraform or OpenTofu IAM role *with* the code change—not after a failed deploy. ([See a live example on PR #1](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1).)

### 2. A cold-path safety check before CloudTrail-only tools delete your failover permissions

Runtime IAM right-sizing tools look at 30 to 90 days of CloudTrail logs and tell you: *"Your role has `s3:ListAllMyBuckets` and `route53:ChangeResourceRecordSets`, but they haven't fired in 60 days—delete them!"*
- Then an outage hits, your disaster-recovery failover or quarterly reconciliation function executes for the first time in six months, and it crashes with `AccessDenied` because the CIEM tool pruned a cold code path.
- Diffing your granted IAM role and CloudTrail logs against CCE's static call-site inventory separates **truly dead permissions** (granted in IAM, zero call sites anywhere in source—safe to delete) from **cold failover paths** (cold at runtime, but wired to a real function in `src/`—do not blindly prune).

| Use case | How CCE helps in practice |
|---------|----------------|
| **Pre-merge Cloud API review** | Flag newly added AWS, Google Cloud Platform (GCP), or Microsoft Azure SDK calls on the PR before merge |
| **Cold failover protection** | Prove a permission is still referenced by a disaster-recovery function before stripping it based on 30-day CloudTrail logs |
| **Starting an IAM review** | Give reviewers deterministic `file:line` call sites and candidate action names in seconds without dumping a 100k-line repo into a large language model (LLM) |
| **Internal SDK wrappers & tech debt** | Map internal platform libraries or deprecated packages (`TECH_DEBT`) via declarative YAML lenses (`--mapper-file` + `--mapper-sha256`) |
| **Strict policy drafts** | Export starter `aws-iam.json` and strict catalog-mapped `gcp-iam.yaml` / `azure-rbac.json` drafts (failing closed whenever an operation isn't catalog-verified) |

![Static CCE path from SDK source call sites through parsing and lenses to candidate entitlements for human and CI review](/assets/images/diagrams/july-workflows/cce-source-to-entitlement.svg)

*Mapped operations are deterministic call-site receipts, not a finished IAM policy.*

---

## What CCE is not

A security tool earns trust by being upfront about where static AST analysis stops:

| Limitation | Why it matters in the real world |
|------------|--------|
| **Not a finished, deploy-ready IAM policy generator** | Real least privilege requires resource Amazon Resource Names (ARNs)—bucket names, Key Management Service (KMS) keys, queue URLs—and `Condition` blocks. Those almost always come from runtime environment variables or Terraform outputs, not string literals in source code. CCE gives you the candidate *actions*; you still scope the *resources*. |
| **Does not see implicit downstream wire calls** | A single SDK call in your code (e.g., writing to an encrypted Amazon Simple Storage Service (S3) bucket or DynamoDB table) can trigger multiple IAM checks on the wire (`kms:GenerateDataKey`, `kms:Decrypt`) that do not appear as method calls in your AST. Combine static call-site diffs with deployment tests or runtime audit logs. |
| **Internal wrappers need a lens** | If your microservice calls `platform.Storage.Save()` from an internal Go module or Python package instead of raw `boto3`, scanning only the microservice repo won't see inside the wrapper unless you either scan the wrapper repo or add a custom YAML lens rule. |
| **Never guesses permissions into strict roles** | For GCP IAM (`gcp-iam.yaml`) and Azure RBAC (`azure-rbac.json`), `stackgenhq/cce-action` runs in strict catalog mode (never passing `--allow-inferred`). If even one operation lacks an exact catalog match, role generation fails closed instead of publishing a partial or guessed role. |
| **An empty scan is not a security proof** | Dynamic reflection, runtime plugin loading, or shelling out to external CLI binaries won't show up in a static syntax tree. |

Full list: [Known limitations](https://appcd-dev.github.io/cce/reference/known-limitations/).

---

## Core concepts

| Term | What it is |
|------|------------|
| **Entitlement row** | One mapped call site: `(provider, resource, operation)` plus `file`, `line`, `column`, `method`, and `signature`—a candidate operation receipt, not a granted permission |
| **Lens** | YAML Ain’t Markup Language (YAML) mapper (`--mapper-file`) that turns internal SDK wrappers or custom library patterns into `(provider, resource, operation)` tuples, pinned by SHA-256 (`--mapper-sha256`) |
| **Gate 0 (`cce lens verify`)** | Deterministic fixture test comparing a candidate lens against the current lens so mapper edits never silently drop cloud detections |
| **Access Request (`cce-access-request/v1`)** | Commit-pinned JSON receipt grouping deduplicated operations, call-site counts, and `lens_sha256` for IAM / Terraform review |
| **Diff (`cce diff`)** | Compares two JSON scan reports (`--fail-new` gates CI when a PR adds unreviewed cloud operations) |

**Mapper precedence:** With `--mapper-file`, your lens runs **first**; built-in cloud rules fill gaps when the lens does not match.

**Filters:** `--filter cloud` keeps built-in cloud providers only. Use `--filter all` when your custom lens emits non-cloud labels (`PLATFORM`, `TECH_DEBT`, …).

---

## Install

| Where | How |
|-------|-----|
| **macOS / Linux (Homebrew)** | `brew install stackgenhq/homebrew-stackgen/cce` ([formula](https://github.com/stackgenhq/homebrew-stackgen/blob/main/cce.rb)) |
| **GitHub Actions (Marketplace)** | [`stackgenhq/cce-action@v1`](https://github.com/marketplace/actions/stackgen-cce-scan) (installs `cce 0.0.59` via SHA-256-pinned & SLSA-attested release tarball across Linux and macOS) |
| **Container** | `docker pull ghcr.io/stackgenhq/cce:0.0.59` |

```bash
# Local CLI via Homebrew
brew tap stackgenhq/homebrew-stackgen
brew install stackgenhq/homebrew-stackgen/cce
cce --version

# First-run evaluation bundle (HTML report + Cloud API BOM + SARIF + suggested CI workflow)
cce quickstart .

# Docker
docker run --rm -v "$PWD:$PWD" -w "$PWD" ghcr.io/stackgenhq/cce:0.0.59 \
  --folder . --language GO --filter cloud --format json --output report.json
```

---

## CLI cheat sheet

Run from your project root. CCE honors **`.gitignore`** by default (skips `vendor/`, `node_modules/`, …).

| Goal | Command |
|------|---------|
| First-run evaluation bundle (HTML, BOM, SARIF, lens lock) | `cce quickstart .` |
| Preview candidate files (no parse) | `cce plan --folder . --language AUTO` |
| Cloud API call-site scan (JSON) | `cce --folder . --language AUTO --filter cloud --format json --output scan.json` |
| SARIF for GitHub Code Scanning | `cce --folder . --filter cloud --format sarif --output findings.sarif` |
| Scan with a SHA-256-pinned custom lens | `cce --folder . --filter all --mapper-file .cce/lens.yaml --mapper-sha256 <sha256> --format json --output scan.json` |
| Export starter AWS IAM or strict GCP / Azure / Kubernetes role | `cce policy export scan.json --format aws-iam --provider AWS -o aws-iam.json` |
| Export strict Kubernetes `rbac.authorization.k8s.io/v1` `Role` | `cce policy export scan.json --format k8s-rbac --provider KUBERNETES -o k8s-rbac.yaml` |
| Export self-contained cloud-neutral E-SBOM (`esbom-v1`) | `cce policy export scan.json --format esbom -o esbom.json` |
| Export OpenSSF Gemara Layer 4 evaluation log (`go-gemara`) | `cce policy export scan.json --format gemara-log -o gemara-log.json` |
| Three-plane entitlement reconciliation (Code vs. IAM vs. Runtime) | `cce reconcile --esbom esbom.json --granted granted-iam.json --runtime cloudtrail.json -o triad-verdict.json` |
| Commit-pinned IAM access request (`cce-access-request/v1`) | `cce access-request . --service payments-api --output cce-access-request.json` |
| Verify custom lens changes against regression (Gate 0) | `cce lens verify --fixture testdata/lens-fixture --current current.yaml --candidate candidate.yaml` |
| PR diff gate | `cce diff baseline.json current.json --fail-new` |

---

## Worked example: [external-dns](https://github.com/kubernetes-sigs/external-dns)

[kubernetes-sigs/external-dns](https://github.com/kubernetes-sigs/external-dns) syncs Kubernetes services to Domain Name System (DNS) providers. The AWS provider is a small Go package using **AWS SDK for Go v2** (Route 53 + Security Token Service (STS)). Real software, not a toy repo.

### Scan

```bash
git clone --depth 1 https://github.com/kubernetes-sigs/external-dns.git
cd external-dns

cce -folder provider/aws -language GO -filter cloud \
  -format json -output external-dns-aws.json
```

CCE parses `provider/aws` with tree-sitter and emits `(provider, resource, operation)` tuples for mapped calls, including Route 53 operations and STS assume-role wiring.

### Derive IAM actions

```bash
jq -r '.entitlements[]
  | select(.provider == "AWS")
  | "\(.resource):\(.operation)"' external-dns-aws.json | sort -u
```

CCE proposes action names from mapped static call sites; confirm them against the AWS action model and the actual deployment path. Resource Amazon Resource Names (ARNs) and condition keys need separate policy review in Terraform or IRSA. The following JSON is an illustrative starting point, not a deployable least-privilege policy: each action may need its own resource scope.

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["route53:ListHostedZones", "route53:ChangeResourceRecordSets", "sts:AssumeRole"],
    "Resource": ["arn:aws:route53:::hostedzone/YOUR_ZONE_ID"]
  }]
}
```

### What to expect on `provider/aws`

| AWS area | Why it shows up |
|----------|-----------------|
| **route53** | Hosted zones, record sets, change batches |
| **sts** | Assume-role chain for cross-account Route 53 |

Optional DynamoDB registry backend: scan `registry/dynamodb` separately — a second IAM story. There is **no Amazon Simple Storage Service (S3)** in the AWS provider package.

### Local PR gate

```bash
cce -folder provider/aws -language GO -filter cloud -format json -output after.json
cce diff baseline.json after.json --fail-new
```

---

## Recipes and packs

Discover built-in analysis recipes:

```bash
cce catalog --remote
```

**Modernization pack** (cloud + SDK uplift + tech-debt in one parse):

```bash
cce run -folder . -language AUTO -pack modernization-pack -remote -output pack.json
jq '.summary' pack.json
```

Public lenses are hosted at `https://releases.stackgen.com/cce/lenses/…` and `…/cce/recipes/latest/`.

| Recipe id | Purpose |
|-----------|---------|
| `cloud-entitlements` | Built-in cloud SDK → IAM-oriented tuples |
| `sdk-uplift` | Legacy vs modern SDK labels |
| `tech-debt-inventory` | Deprecated / forbidden library call sites |
| `cve-reachability` | CVE-related package usage at call sites |
| `platform-adoption` | Internal platform SDK vs direct cloud SDK |
| `pre-deploy-iam-review` | Same extraction as cloud entitlements, CI-oriented |
| `change-control` | Signal for new cloud API usage |

Details: [Analysis recipes & packs](https://appcd-dev.github.io/cce/reference/analysis-recipes/).

---

## Enterprise lenses and catalogs

Real enterprise services rarely call raw `boto3` or `aws-sdk-go-v2` everywhere; platform teams wrap cloud clients inside internal packages. You can teach CCE your organization's wrappers with a YAML lens—and pin its SHA-256 digest so a modified remote file cannot silently alter scan results.

**Path A — repo-local lens (hashed automatically in CI):**

```bash
cce --folder . --language AUTO --filter all \
  --mapper-file .cce/platform-lens.yaml \
  --mapper-sha256 "$(shasum -a 256 .cce/platform-lens.yaml | awk '{print $1}')" \
  --format json --output idp-inventory.json
```

**Path B — verify lens changes with Gate 0 (`cce lens verify`):**

Before merging a change to an organization lens, test it against a fixture corpus so a rule edit doesn't regress existing detections:

```bash
cce lens verify \
  --fixture testdata/lens-fixture \
  --current current.yaml \
  --candidate candidate.yaml \
  --language PYTHON
```

Full guide: [Custom lenses](https://appcd-dev.github.io/cce/guides/lenses/) and [Enterprise lenses and catalogs](https://appcd-dev.github.io/cce/guides/enterprise-lenses-and-catalogs/).

---

## GitHub Actions

Add CCE to any repository using **[`stackgenhq/cce-action@v1`](https://github.com/marketplace/actions/stackgen-cce-scan)** on the GitHub Marketplace. It pulls the tested `ghcr.io/stackgenhq/cce:0.0.38` binary onto the runner with zero account setup and telemetry/diagnostics off by default.

### 1. Pull-Request Cloud API diff (catch new SDK calls before merge)

`.github/workflows/cloud-api-pr-review.yml`:

{% raw %}
```yaml
name: Cloud API PR Review

on:
  pull_request:

permissions:
  contents: read
  packages: read
  pull-requests: write
  security-events: write

jobs:
  cloud-api-review:
    uses: stackgenhq/cce-action/.github/workflows/pr-review.yml@v1
    with:
      language: AUTO
      filter: cloud
      fail-new: false # set true to block PRs that add unreviewed cloud APIs
```
{% endraw %}

See a live sticky PR diff comment on **[`Code-Context-Engine/esbom-reference-demo#1`](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)**, where an AI coding agent added `secretsmanager.get_secret_value()` and `sts.assume_role()` with zero `requirements.txt` changes.

### 2. Scan inside an existing job + export strict policy drafts

{% raw %}
```yaml
- uses: actions/checkout@v4

- name: Scan repository for Cloud API call sites
  id: cce
  uses: stackgenhq/cce-action@v1
  with:
    path: provider/aws
    language: GO
    filter: cloud
    export-policies: true
    scan-timeout: "300"
```
{% endraw %}

### 3. Pinned custom lens + `cce-access-request/v1` receipt + Gate 0

{% raw %}
```yaml
# Scan with a repo-local lens (SHA-256 hashed automatically) and fail if the lens adds 0 operations
- uses: stackgenhq/cce-action@v1
  with:
    path: src
    language: PYTHON
    filter: all
    lens: .cce/platform-lens.yaml
    lens-required: true

# Generate a commit-bound cce-access-request/v1 JSON artifact for IAM review
- uses: stackgenhq/cce-action/access-request@v1
  with:
    path: src
    service: payments-api
    lens: .cce/platform-lens.yaml

# Gate 0: verify a candidate lens against a fixture corpus with zero regressions
- uses: stackgenhq/cce-action/lens-verify@v1
  with:
    fixture: testdata/lens-fixture
    current: testdata/lens-fixture/current.yaml
    candidate: testdata/lens-fixture/candidate.yaml
    language: PYTHON
```
{% endraw %}

More copy-pasteable workflows: [`stackgenhq/cce-action/examples`](https://github.com/stackgenhq/cce-action/tree/main/examples) and the **[Developer guide](https://stackgenhq.github.io/cce-action/)**.

---

## Reading the output

### Scan JSON (`scan.json`)

```json
{
  "files_scanned": 9,
  "entitlements": [ … ],
  "summary": {
    "total_entitlements": 11,
    "by_provider": { "AWS": 11 }
  }
}
```

| Field | Meaning |
|-------|---------|
| `provider` | `AWS`, `GCP`, `AZURE`, `KUBERNETES`, `TECH_DEBT`, … |
| `resource` | Service or K8s resource identifier (`route53`, `sts`, `s3`, `secretsmanager`, `secrets`, `deployments`, …) |
| `operation` | SDK operation or RBAC verb (`ListHostedZones`, `AssumeRole`, `get_secret_value`, `get`, `list`, …) |
| `mapping_source` | `catalog_mapped` (verified catalog rule), `custom_lens` (SHA-256-pinned YAML lens), or `sdk_inferred` (heuristic match; excluded from strict role exports) |
| `commit`, `lens_file_sha256` | Git commit SHA and custom lens SHA-256 digest stamped directly onto every row |
| `file`, `line`, `column` | Exact call-site location in your repository |
| `method`, `signature` | Resolved SDK method and call expression for reviewers |

```bash
jq '.summary' external-dns-aws.json
jq -r '.entitlements[] | "\(.file):\(.line) \(.resource):\(.operation) [\(.mapping_source)]"' external-dns-aws.json | sort -u
```

**Step outputs from `stackgenhq/cce-action@v1` (`v0.6.0` / `cce v0.0.59`):** `report-path`, `entitlement-count`, `aws-iam-path`, `gcp-iam-path` (strict catalog-only), `azure-rbac-path` (strict catalog-only), `k8s-rbac-path` (strict `rbac.authorization.k8s.io/v1` `Role` YAML), `esbom-path` (self-contained `esbom-v1`), `intoto-statement-path` (`https://in-toto.io/Statement/v1`), `gemara-log-path` (automated **[OpenSSF Gemara](https://github.com/gemaraproj/go-gemara)** Layer 4 report card grading controls `CNSC-ESBOM-01.1` through `05.1`), `lens-file-sha256`, and `lens-new-operation-count`.

### Diff JSON (PR gate)

When no new cloud operations are introduced:

```json
{
  "baseline_total": 11,
  "current_total": 11,
  "added": null,
  "removed": null,
  "provider_delta": { "AWS": 0 }
}
```

Mapped new SDK usage appears in **`added`** — that is what `--fail-new` (or `fail-new: true` in `pr-review.yml@v1`) enforces. Review each added `resource`/`operation` as a new cloud dependency; remember that an empty diff only means no new *mapped* static call sites were added.

---

## How it fits your workflow

| Step | What happens |
|------|----------------|
| **1. Code** | Developer or AI coding agent adds or modifies cloud SDK calls |
| **2. PR Diff** | `stackgenhq/cce-action/.github/workflows/pr-review.yml@v1` flags `+Added / −Removed` Cloud API call sites on the PR |
| **3. Scope IAM** | Use the candidate actions and `file:line` receipts to update your Terraform / OpenTofu IAM role with specific resource ARNs |
| **4. Prune Safely** | Before deleting an "unused" permission flagged by 30-day CloudTrail logs, check CCE's AST inventory to make sure it isn't wired to a cold disaster-recovery function |

---

## Resources

| Resource | Link |
|----------|------|
| **GitHub Marketplace Action** | [`stackgenhq/cce-action@v1` (StackGen CCE Scan)](https://github.com/marketplace/actions/stackgen-cce-scan) |
| **Action Developer Guide** | [stackgenhq.github.io/cce-action](https://stackgenhq.github.io/cce-action/) |
| **Live Demo Repo & PR #1 Diff** | [Code-Context-Engine/esbom-reference-demo](https://github.com/Code-Context-Engine/esbom-reference-demo) · [PR #1](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1) |
| **Code Context Engine Portal** | [code-context-engine.github.io](https://code-context-engine.github.io/) |
| **CLI Documentation** | [appcd-dev.github.io/cce](https://appcd-dev.github.io/cce/) |
| **Release Tarballs & SLSA Provenance** | [`appcd-dev/cce` Releases (`v0.0.59`, SHA-256 + `gh attestation verify`)](https://github.com/appcd-dev/cce/releases) |
| **Container Image** | [`ghcr.io/stackgenhq/cce:0.0.59`](https://github.com/stackgenhq/homebrew-stackgen/pkgs/container/cce) |
| **Homebrew Tap** | [stackgenhq/homebrew-stackgen](https://github.com/stackgenhq/homebrew-stackgen) |
| **Custom Lens Guide** | [Plain-language lens guide](https://appcd-dev.github.io/cce/guides/lenses/) |
| **Known Limitations** | [Static-analysis boundaries](https://appcd-dev.github.io/cce/reference/known-limitations/) |

---

## Where the scan ends

AI-assisted development lowered the cost of **adding** cloud SDK calls to almost zero. It did not lower the cost of **getting authorization wrong**—or the cost of a failed deploy when a new `secretsmanager` or `sts` call hits staging without the matching IAM update.

A static AST scan won't write your resource ARN conditions or replace runtime testing. What it does is remove the guesswork: **show me the cloud calls in this source tree, show me where they live, and show me what this pull request changed.**

---

*Sabith builds production AI and cloud governance systems in Go. Related on this blog: [Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Closing the Cloud Privilege Gap](/blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/) · [Static Code-to-Cloud E-SBOM Whitepaper Specification](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/) · [Live E-SBOM Reference Demo (`Code-Context-Engine/esbom-reference-demo`)](https://github.com/Code-Context-Engine/esbom-reference-demo) · [Code Context Engine Portal](https://code-context-engine.github.io/) · [The Agent Wrote the Code. Least Privilege Is Still Your Job](/blog/coding-agent-least-privilege-cce/) · [defense-in-depth for agents](/blog/defense-in-depth/) · [Terraform for agent governance](/blog/terraform-config/).*
