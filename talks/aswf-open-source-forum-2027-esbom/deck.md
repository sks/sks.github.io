---
marp: true
theme: production-notes
title: "Beyond Package SBOMs: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)"
description: "Catching AI Coding Agent Privilege Drift in Studio & Cloud Pipelines with Deterministic AST Verification — ASWF Open Source Forum 2027"
size: 16:9
paginate: true
footer: 'ASWF Open Source Forum 2027 · Sabith K Soopy · code-context-engine.github.io · stackgenhq/cce-action'
---

<!-- _class: title-slide -->

# Beyond Package SBOMs: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)

## Catching AI Coding Agent Privilege Drift in Studio & Cloud Production Pipelines

Sabith K Soopy · Founding Principal Engineer, StackGen  
Academy Software Foundation (ASWF) Open Source Forum · Feb 18, 2027 · Los Angeles, CA

<!-- SPEAKER 0:40 — Welcome ASWF leaders; open-source specification + GitHub Action + reference demo aligned with CNCF TAG Security and Compliance -->

---

## The 4-Line Pull Request Your Package SBOM Missed

Picture a studio pipeline tool or cloud microservice that **already imports `boto3` or `aws-sdk-go-v2`** to read shot assets from one S3 bucket (`s3:GetObject`).

An AI coding assistant or contributor opens a pull request adding **4 lines of Python**:

```python
sm = boto3.client("secretsmanager")
token = sm.get_secret_value(SecretId=os.getenv("VAULT_SECRET"))
sts = boto3.client("sts")
sts.assume_role(RoleArn=target_role, RoleSessionName="render-sync")
```

- **`requirements.txt` / `go.mod` / `rez` manifest diff:** `0 lines changed`
- **SPDX & CycloneDX Package SBOM diff:** `0 changes`
- **Actual Cloud Blast Radius:** Expanded to **Secret Extraction** + **Cross-Account Role Assumption**

<!-- SPEAKER 1:00 — The core hook: why package SBOMs show zero diff when an AI agent adds privileged cloud API calls -->

---

## Why Studio & Cloud Pipelines Are Uniquely Exposed

In digital production and cloud engineering, **AI coding agents** have dropped the cost of wiring new cloud SDK calls to near zero:

- **Pre-existing multi-service SDKs:** Every Python (`boto3`), Go (`aws-sdk-go-v2`), C++, or Node worker already links the cloud SDK
- **Mocked unit tests pass:** CI unit tests mock the SDK client — so new privilege requirements stay invisible until staging fails with `403 AccessDenied`
- **The Friday-afternoon wildcard fix:** Under delivery pressure, engineers widen Terraform / IAM roles to `s3:*` or `secretsmanager:*` to unblock the render or deploy
- **Content security stakes:** In motion picture & media pipelines (MPA / TPN security models), an over-privileged worker role exposes unreleased show buckets across projects

<!-- SPEAKER 0:55 — Connect directly to studio security: shot/show bucket isolation and AI-generated pipeline scripts -->

---

## The Supply-Chain Metadata Gap

What existing CNCF & OpenSSF supply-chain artifacts actually verify:

| Supply Chain Artifact | Standard | Granularity | Example Record | Catches New `sts:AssumeRole` in Existing SDK? |
|-----------------------|----------|-------------|----------------|-----------------------------------------------|
| **Package SBOM** | SPDX / CycloneDX | Package / Module | `pkg:pypi/boto3@1.35.0` | **No** (`requirements.txt` unchanged) |
| **Function SBOM / VEX** | f-SBOM / OpenVEX | Library Symbol | `urllib3.PoolManager` | **No** (tracks CVE reachability, not cloud APIs) |
| **Build Provenance** | SLSA / in-toto | Builder Identity | `slsa.dev/provenance/v1` | **No** (attests who built, not what APIs it calls) |
| **IaC Policy Scan** | OPA / Checkov | Terraform / OpenTofu | `aws_iam_role_policy` | **No** (scans granted IAM, not app source code) |
| **Entitlement SBOM (E-SBOM)** | **Open Spec (`esbom.json`)** | **AST Call Site** | **`("AWS","sts","assume_role")` at `sync.py:56`** | **YES (flags `+2` new tuples on the PR)** |

<!-- SPEAKER 1:05 — Walk the table row by row: Package SBOM, VEX, SLSA, IaC scan vs E-SBOM -->

---

![w:920](../../assets/images/diagrams/go-agents/static-code-to-cloud-esbom-architecture.svg)

<!-- SPEAKER 0:50 — Figure 1: E-SBOM mapped across Develop -> Distribute -> Deploy -> Runtime and the Three-Plane Triad -->

---

## Think "`git diff` for Cloud API Calls" — Not Compliance PDFs

Nobody wants another compliance JSON file archived in an S3 bucket and never read.

A **Static Code-to-Cloud E-SBOM** is an engineering primitive extracted directly from source-code Abstract Syntax Trees (`tree-sitter` across **Python, Go, Java, and JavaScript/TypeScript**):

- **Zero cloud credentials required** in CI
- **Zero proprietary code sent to an LLM** (100% deterministic local AST parse in ~10–18 seconds)
- **Three machine-readable receipts per commit:**
  1. `scan.json` — Exact `(file, line, column, method, signature)` call-site receipts
  2. `esbom.json` — Cloud-neutral Entitlement Bill of Materials
  3. `cce-access-request/v1` — Commit-pinned, SHA-256-verified IAM access contract

<!-- SPEAKER 0:55 — Emphasize deterministic tree-sitter AST analysis: no LLM guessing, no cloud credentials in CI -->

---

![w:900](../../assets/images/diagrams/july-workflows/cce-source-to-entitlement.svg)

<!-- SPEAKER 0:45 — Walk the pipeline: tree-sitter AST -> call-site resolution -> catalog + custom lens -> E-SBOM & PR diff -->

---

## Anatomy of a Deterministic Call-Site Receipt (`scan.json`)

When scanning source code at commit `SHA`, every cloud operation carries verifiable coordinates:

```json
{
  "provider": "AWS",
  "resource": "secretsmanager",
  "operation": "get_secret_value",
  "file": "pipeline/shot_publisher/telemetry_dispatcher.py",
  "line": 19,
  "column": 19,
  "method": "boto3.client('secretsmanager').get_secret_value",
  "signature": "sm_client.get_secret_value(SecretId=os.getenv('AUTH_SECRET'))",
  "import_path": "boto3.client('secretsmanager')"
}
```

And condenses into a commit-bound **`cce-access-request/v1`** contract with `lens_sha256` and explicit `mapping_source` (`catalog_mapped`, `custom_lens`, or `sdk_inferred`).

<!-- SPEAKER 0:50 — Point out file:line coordinates and mapping_source provenance -->

---

## The Three-Plane Cloud Entitlement Verification Triad

Why runtime-only CloudTrail tools (CIEM) and static-only scanners both fail alone:

$$\text{Plane A (Static E-SBOM)} \quad \cap \quad \text{Plane B (Granted IaC Policy)} \quad \cap \quad \text{Plane C (Runtime Audit Logs)}$$

| Set Difference | Formula | What It Actually Means in Production |
|----------------|---------|--------------------------------------|
| **1. Truly Dead Privilege** | $\text{Plane B} \setminus \text{Plane A} \neq \emptyset$ | Granted in Terraform/IAM, **zero lines of source code can call it**. Safe to prune! |
| **2. Cold / Failover Code Paths** | $\text{Plane A} \setminus \text{Plane C} \neq \emptyset$ | In source AST (`verify_failover_buckets()`), but $0$ calls in 30-day CloudTrail. **Do NOT blindly delete!** |
| **3. Unmapped Wrapper or Breach** | $\text{Plane C} \setminus \text{Plane A} \neq \emptyset$ | Fired in production CloudTrail, **absent from Static E-SBOM**. Unmapped dynamic plugin or credential abuse! |

<!-- SPEAKER 1:15 — This is the most important conceptual slide: why 30-day CloudTrail pruning breaks disaster recovery failover! -->

---

## Five Supply-Chain Guardrails for High-Trust E-SBOMs

If an E-SBOM is going to be a CI/CD gate rather than advisory noise, it must enforce five invariants:

1. **Strict Fail-Closed Role Derivation** (Never guess permissions into production roles)
2. **Content-Addressed Custom Lenses (`--mapper-sha256`)** for internal studio/platform SDK wrappers
3. **Gate 0 Deterministic Lens Regression Verification (`cce lens verify`)**
4. **Pull-Request Cloud API Diff Gates (`pr-review.yml`)** with sticky PR comments & SARIF
5. **Explicit Static-vs-Runtime Trust Boundaries** (honesty about where static AST analysis stops)

Let's look at how each guardrail works in practice.

<!-- SPEAKER 0:45 — Roadmap of the 5 engineering guardrails -->

---

## Guardrail 1: Separate Evidence Inventory from Strict Role Synthesis

Inventory and authorization have **opposite failure modes**:

<div class="columns">

<div>

### Evidence Inventory (`scan.json` / `esbom.json`)

- Goal: **Maximum Recall**
- Records every call site, including heuristic matches (`mapping_source: "sdk_inferred"`)
- Ensures human security reviewers never miss an unfamiliar SDK method

</div>

<div>

### Automated Role Export (`gcp-iam.yaml` / `azure-rbac.json`)

- Goal: **Zero Guessed Privilege**
- Runs strictly **without `--allow-inferred`**
- If *any* operation is `sdk_inferred` (`DefinitelyUnknown`), role export **fails closed** and deletes partial output

</div>

</div>

Verified in CI across 5 deterministic test suites (`unknown-gcp`, `mixed-gcp`, `catalog-gcp`, `mixed-azure`, `catalog-azure`).

<!-- SPEAKER 1:00 — Explain why partial or guessed IAM roles are worse than no automated role -->

---

## Guardrail 2 & 3: SHA-256 Lenses & Gate 0 Regression Verification

Real studio & platform codebases wrap cloud SDKs inside internal libraries (`studio.asset_store.publish_shot()` or `internal/platform/secretstore`).

- **Declarative YAML Lenses (`.cce/studio-lens.yaml`):** Map internal wrapper methods to canonical `(provider, resource, operation)` tuples
- **Supply-Chain Pinning (`--mapper-sha256`):** A tampered lens could hide a backdoor call; remote/local lenses are cryptographically hashed and stamped into `lens_sha256`
- **Gate 0 (`cce lens verify`):** Runs both `current.yaml` and `candidate.yaml` against a pinned fixture tree and fails CI if a lens edit silently drops existing detections (`regressed-count > 0`)

<!-- SPEAKER 0:55 — How studios with custom Python/C++/Go asset wrappers map their internal APIs safely -->

---

## Guardrail 4: Live Pull-Request Cloud API Diff (`Code-Context-Engine/esbom-reference-demo#1`)

On every pull request, `pr-review.yml` scans the base branch and PR head branch with the pinned lens:

| Check on PR #1 (`+4 / -0` Python lines) | SPDX / CycloneDX Diff | `cce-action` E-SBOM PR Gate |
|-----------------------------------------|-----------------------|-----------------------------|
| `boto3.client('secretsmanager').get_secret_value` | `0 changes` | **Flagged (`+1` `AWS:secretsmanager:get_secret_value` at `line 52`)** |
| `boto3.client('sts').assume_role` | `0 changes` | **Flagged (`+1` `AWS:sts:assume_role` at `line 56`)** |
| Internal wrapper ` audit_http_get()` | `0 changes` | **Flagged via SHA-256 Lens (`custom_lens`)** |
| Execution Time & Credentials | N/A | **18 seconds · 0 cloud credentials · GitHub SARIF + Sticky Comment** |

<!-- SPEAKER 0:55 — Concrete walk-through of Pull Request #1 in Code-Context-Engine/esbom-reference-demo -->

---

## Guardrail 5: Where Static AST Analysis Stops (Being Honest)

A credible specification must state explicitly what static AST parsing **cannot** do:

1. **Runtime Resource ARNs from Environment Variables:**
   - Static AST sees `s3:GetObject` on `os.getenv("SHOT_BUCKET")`; Terraform/OpenTofu and human reviewers still scope the bucket ARN (`arn:aws:s3:::show-alpha-plates/*`)
2. **Implicit Downstream Cloud Wire Calls:**
   - Calling `s3.put_object()` on a KMS-encrypted bucket triggers `kms:GenerateDataKey` on the AWS wire without an AST node in app code
3. **Runtime Agent Tool-Call Execution Plane:**
   - E-SBOM governs the *code the agent writes*; governing the *tools the agent executes at runtime* requires a Policy Decision Point (Open Policy Agent + AST shell classification)

<!-- SPEAKER 1:00 — Engineers respect honesty: call out the 3 non-goals explicitly -->

---

![w:900](../../assets/images/diagrams/oct/opa-tool-boundary.svg)

<!-- SPEAKER 0:45 — Show how Static E-SBOM (build-time code intent) pairs with OPA + AST Shell Guardrails (runtime agent tool authorization) -->

---

## Complementary Plane: Governing Agent Runtime Tool Calls with OPA & AST Shell Analysis

When an autonomous coding or pipeline agent executes shell or Model Context Protocol (`MCP`) tools:

- **Build-Time Plane (`cce-action` E-SBOM):** Verifies the cloud API entitlements of the committed code
- **Runtime Plane (Open Policy Agent + `mvdan/sh` AST Parser):**
  - Parses every agent shell command into an AST (defeating subshell `$(...)`, pipeline, and variable-expansion bypasses)
  - Classifies tool calls into a **5-tier severity taxonomy** (`ReadOnly`, `LocalMutation`, `RemoteScoped`, `Destructive`, `Forbidden`)
  - Routes state-mutating operations to human-on-the-loop approval via Rego policy

<!-- SPEAKER 0:50 — Tie the build-time E-SBOM plane and runtime OPA guardrail plane together -->

---

![w:920](../../assets/images/diagrams/go-agents/ast-shell-severity-five-tier-gate.svg)

<!-- SPEAKER 0:40 — 5-tier AST shell severity gate in Go -->

---

## Standards Alignment: CNCF TAG Security & Compliance, OpenSSF Gemara & NIST SSDF

Our standalone 10-page whitepaper specification is structured directly for:

- **CNCF `cncf/toc` (`TAG Security and Compliance`):**
  - Aligns with [`cncf/toc#1942`](https://github.com/cncf/toc/issues/1942) (*Cloud Native AI Security Whitepaper — AI Agents*)
  - Aligns with [`cncf/toc#1709`](https://github.com/cncf/toc/issues/1709) (*Supply Chain Insights* — rebuilding metadata from source trees)
  - Aligns with [`cncf/toc#1910`](https://github.com/cncf/toc/issues/1910) (*Cloud Native Security Controls Catalog Refresh*)
- **OpenSSF Gemara (`gemara.openssf.org`) Layer 2/3 YAML Controls:**
  - Machine-readable threats & assessment requirements `CNSC-ESBOM-01` through `CNSC-ESBOM-05`
- **NIST SSDF v1.1 (SP 800-218) & OWASP LLM06 (Excessive Agency)**

<!-- SPEAKER 0:50 — Highlight standards ecosystem contribution: CNCF TOC, OpenSSF Gemara, NIST SSDF -->

---

## Drop-In GitHub Actions Adoption in 15 Lines of YAML

```yaml
name: Cloud API PR Review
on: [pull_request]
permissions:
  contents: read
  pull-requests: write
  security-events: write

jobs:
  cloud-api-diff:
    uses: stackgenhq/cce-action/.github/workflows/pr-review.yml@v1
    with:
      language: AUTO
      filter: all
      lens: .cce/platform-wrappers.yaml
      fail-new: false
```

Runs on standard Linux runners in **~10–18 seconds** with **zero cloud credentials**.

<!-- SPEAKER 0:45 — Screenshot slide: 15 lines of YAML to get sticky PR Cloud API diffs + SARIF -->

---

## Five Takeaways for Your Studio & Platform Security Team

1. **Package SBOMs (`SPDX`/`CycloneDX`) are blind to cloud SDK privilege drift** when `boto3` or `aws-sdk-go-v2` is already installed
2. **Treat Cloud API diffs like `git diff` on pull requests** — catch new `secretsmanager` or `sts` calls before staging breaks with `AccessDenied`
3. **Never prune IAM roles from 30-day CloudTrail alone** — intersect **Plane A (Static E-SBOM)**, **Plane B (Granted IAM)**, and **Plane C (Runtime Audit)** to protect cold failover paths
4. **Separate evidence inventory from role export** — log `sdk_inferred` for humans, but **fail closed** when generating IAM/RBAC role files
5. **Pin custom SDK lenses with SHA-256 and Gate 0 fixture tests** (`cce lens verify`)

<!-- SPEAKER 0:55 — 5 crisp takeaways for studio security & platform leads -->

---

<!-- _class: title-slide -->

# Thank You & Open-Source Reference Links

**Interactive E-SBOM Portal & Spec:** [code-context-engine.github.io](https://code-context-engine.github.io/)  
**Reference Demo & Live PR #1 Diff:** [github.com/Code-Context-Engine/esbom-reference-demo](https://github.com/Code-Context-Engine/esbom-reference-demo)  
**GitHub Action (`stackgenhq/cce-action@v1`):** [github.com/stackgenhq/cce-action](https://github.com/stackgenhq/cce-action)  
**CNCF TAG Security Whitepaper Draft:** [productionnotes.dev/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/](https://productionnotes.dev/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/)

Sabith K Soopy · [@sks](https://github.com/sks) · Founding Principal Engineer, StackGen

<!-- SPEAKER 0:30 — Thank ASWF & Linux Foundation; invite feedback on the E-SBOM specification and Gemara controls -->
