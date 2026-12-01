---
layout: post
title: "Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): A Proposal for CNCF TAG Security and AI Agent Supply Chains"
date: 2026-11-30 21:00:00 -0800
description: "Why SPDX and CycloneDX package SBOMs show zero diff when an AI coding agent adds sts:AssumeRole or secretsmanager:GetSecretValue to an existing SDK—and how Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) close the cloud blast-radius gap with tree-sitter AST receipts, SHA-256-pinned lenses, strict role derivation, and a three-plane CNCF TAG Security verification model."
image: /assets/images/diagrams/go-agents/static-code-to-cloud-esbom-architecture.svg
tags: [security, cncf, sbom, iam, ai-agents, github-actions, cce, supply-chain, devsecops, platform-engineering]
permalink: /blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/
faqs:
  - question: "What is a Static Code-to-Cloud Entitlement SBOM (E-SBOM) and how does it differ from SPDX or CycloneDX?"
    answer: "A package Software Bill of Materials (SBOM) in Software Package Data Exchange (SPDX) or CycloneDX format inventories library dependencies such as boto3, aws-sdk-go-v2, or @azure/storage-blob. An Entitlement SBOM (E-SBOM) inventories the specific Cloud API operations a codebase invokes across those SDKs—recording normalized (provider, resource, operation) tuples, exact source file and line coordinates, call signatures, and mapping provenance (catalog_mapped, custom_lens, or sdk_inferred)."
  - question: "Why do package SBOMs miss privilege escalation introduced by AI coding agents?"
    answer: "Most cloud microservices already import a multi-service cloud SDK (for example boto3 in Python or aws-sdk-go-v2 in Go). When an AI coding agent or developer adds a new call like secretsmanager.get_secret_value() or sts.assume_role() using an already-installed SDK, go.mod, requirements.txt, and package.json do not change. A package SBOM diff reports zero changes while the workload's required cloud privilege boundary expands."
  - question: "Why should GCP IAM and Azure RBAC policy derivation fail closed on sdk_inferred permissions while the E-SBOM still records them?"
    answer: "Inventory and authorization have opposite failure modes. An E-SBOM or access-request artifact must be comprehensive so human reviewers see every call site, including heuristic or custom-lens matches. By contrast, an automated IAM/RBAC role export (gcp-iam.yaml or azure-rbac.json) must never guess permissions into production: a partial role breaks deployment, and an inferred permission can grant unverified access. Failing closed on unverified permissions routes ambiguous calls to human review."
  - question: "How do SHA-256 lens pins and Gate 0 (cce lens verify) protect the E-SBOM supply chain?"
    answer: "Enterprise teams use custom YAML lenses to map internal SDK wrappers to cloud operations. A tampered or regressed lens could hide privileged calls from CI. Content-addressed lens pinning (--mapper-sha256) hashes local lenses automatically and requires an explicit SHA-256 digest for remote HTTPS lenses. Gate 0 (cce lens verify) runs candidate lenses against a golden fixture corpus in CI and fails closed if any previously mapped operation regresses."
  - question: "How does an E-SBOM fit into CNCF TAG Security's supply chain and AI agent security model?"
    answer: "In the Three-Plane Entitlement Triad, Plane A is the Static E-SBOM (code intent at commit SHA), Plane B is Granted Policy (IAM/RBAC attached via OpenTofu/Terraform/IRSA), and Plane C is Runtime Audit (CloudTrail, GCP Audit Logs, Azure Activity Logs). Diffing Plane B minus Plane A exposes over-privileged roles; diffing Plane C minus Plane A exposes unmapped wrappers, dynamic reflection calls, or runtime credential compromise."
---

Suppose a service in your repository already imports `boto3` to read from one Amazon Simple Storage Service (S3) bucket. An artificial intelligence (AI) coding agent—or a hurried pull request (PR)—adds three lines of Python that call `secretsmanager.get_secret_value()` and `sts.assume_role()`.

Your Software Package Data Exchange (SPDX) or CycloneDX Software Bill of Materials (SBOM) generator runs in continuous integration (CI). **`requirements.txt` did not change. The dependency tree did not change. Your package SBOM diff is completely empty.** Yet the workload's cloud blast radius just expanded from object storage to secret extraction and cross-account role assumption.

As the Cloud Native Computing Foundation (CNCF) Technical Advisory Group for Security ([`github.com/cncf/tag-security`](https://github.com/cncf/tag-security)) expands its guidance on **AI Agent Security, Software Supply Chain Security, and Cloud Entitlements**, we need a supply-chain artifact that bridges source code and cloud Identity and Access Management (IAM).

This post lays out the technical specification and practical implementation for **Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)**—grounded in open-source static analysis with [StackGen Code Context Engine (`cce`)](https://appcd-dev.github.io/cce/) and the [StackGen CCE Scan GitHub Action (`stackgenhq/cce-action@v1`)](https://github.com/marketplace/actions/stackgen-cce-scan)—along with a ready-to-adopt proposal for the CNCF TAG Security whitepaper.

**Key takeaways**

- **Package SBOMs measure library presence; E-SBOMs measure cloud capability intent.** Knowing a container ships `boto3` or `aws-sdk-go-v2` tells an auditor nothing about whether the binary calls `s3:GetObject` or `iam:PassRole`.
- **An E-SBOM binds normalized `(provider, resource, operation)` tuples to commit-pinned source receipts.** Every entry records the exact file, line, column, resolved method, call signature, and mapping provenance (`catalog_mapped`, `custom_lens`, or `sdk_inferred`).
- **Separate comprehensive evidence from strict policy generation.** Emit the cloud-neutral `esbom.json` and `cce-access-request/v1` artifacts unconditionally for review, but **fail closed** (no `--allow-inferred`) when exporting Google Cloud Platform (GCP) IAM (`gcp-iam.yaml`) or Microsoft Azure role-based access control (`azure-rbac.json`) roles if any operation lacks an exact catalog mapping.
- **Treat custom mapping lenses as supply-chain code.** Pin custom lenses by SHA-256 digest (`--mapper-sha256`) and gate lens edits with deterministic fixture regression verification (`cce lens verify` / Gate 0).
- **Reconcile the Three-Plane Entitlement Triad.** Compare **Static E-SBOM (Plane A)** against **Granted IAM/IaC Policy (Plane B)** and **Runtime Cloud Audit Logs (Plane C)** to detect both over-privileged roles (`B - A > 0`) and unmapped or anomalous runtime calls (`C - A > 0`).
{: .key-takeaways}

---

![Static Code-to-Cloud Entitlement SBOM (E-SBOM) Architecture: Closing the Package SBOM Gap, SHA-256 Lens Pinning, Strict Policy Derivation, and the CNCF TAG Security Three-Plane Triad](/assets/images/diagrams/go-agents/static-code-to-cloud-esbom-architecture.svg)

---

## 1. The Package SBOM Blind Spot in Cloud Native and AI-Assisted Repos

Modern cloud-native supply chain frameworks—including Supply-chain Levels for Software Artifacts (SLSA), SPDX, CycloneDX, and Vulnerability Exploitability eXchange (VEX)—excel at answering three questions:

1. **Provenance (SLSA):** *Who built this artifact, from which commit, on which builder?*
2. **Dependency Inventory (SPDX / CycloneDX):** *Which packages and versions are compiled or bundled into this artifact?*
3. **Vulnerability Reachability (f-SBOM / VEX):** *Does the code reach a function affected by a Common Vulnerabilities and Exposures (CVE) advisory?*

None of those three artifacts answers the authorization question that every platform and security team faces before deployment:

> **Which cloud application programming interface (API) operations does this commit intend to call, and did this pull request expand the workload's cloud privilege perimeter?**

| Supply Chain Artifact | Granularity | Example Record | Detects New `sts:AssumeRole` Call in Existing SDK? |
|---|---|---|---|
| **Package SBOM** (SPDX / CycloneDX) | Module / Package | `pkg:pypi/boto3@1.35.0` | **No** (`requirements.txt` unchanged) |
| **Function SBOM** (f-SBOM / VEX) | Library Symbol | `urllib3.PoolManager.urlopen` | **No** (tracks CVE reachability, not cloud APIs) |
| **IaC Policy Scan** (`tfsec` / `checkov`) | Terraform / OpenTofu | `aws_iam_role_policy` allows `s3:*` | **No** (scans granted policy, not application code) |
| **Entitlement SBOM (E-SBOM)** | Cloud API Call Site | `("AWS", "sts", "assume_role")` at `auth/federation.py:42` | **Yes** (fails PR diff gate on newly added tuple) |

This gap becomes acute when teams adopt AI coding assistants and autonomous repo agents. As detailed in [The Agent Wrote the Code. Least Privilege Is Still Your Job](/blog/coding-agent-least-privilege-cce/), coding agents reduce the marginal cost of wiring a new cloud SDK call to near zero. When a deployment subsequently fails with `AccessDenied`, engineers under delivery pressure frequently widen the workload's role to `s3:*` or `secretsmanager:*` because there is no machine-readable contract linking the commit to the exact operations its source tree references.

---

## 2. Anatomy of a Static Code-to-Cloud E-SBOM

A Static Code-to-Cloud E-SBOM is generated directly from the abstract syntax tree (AST) of the source repository (using [tree-sitter](https://tree-sitter.github.io/tree-sitter/) grammars across Go, Python, Java, and JavaScript) without executing application code, requiring cloud credentials, or sending proprietary source files to a large language model (LLM).

In [`cce`](https://appcd-dev.github.io/cce/) (`>= 0.0.38`) and [`stackgenhq/cce-action@v1`](https://github.com/marketplace/actions/stackgen-cce-scan), a single scan produces three complementary machine-readable evidence artifacts:

1. **Primary Call-Site Report (`scan.json`):** Every AST-resolved call site with its file, line, column, method, call signature, and import path.
2. **Cloud-Neutral E-SBOM (`esbom.json`):** Derived via `cce policy export scan.json --format esbom -o esbom.json`, normalizing multi-cloud and custom-lens entitlements into a portable bill of materials.
3. **Versioned IAM Access Request (`cce-access-request/v1`):** Derived via `cce access-request`, grouping deduplicated operations by `(provider, resource, operation)` with call-site counts, commit SHA, service identity, and mapper provenance.

### Verified Call-Site Evidence Row (`scan.json`)

When [`stackgenhq/cce-action@v1`](https://github.com/marketplace/actions/stackgen-cce-scan) scans a Python repository (for example, [`aws-samples/aws-lambda-extensions`](https://github.com/aws-samples/aws-lambda-extensions) at commit `cfed93e212d6415115d6a0a8a10885cded5a2b3b`), each detected cloud operation is recorded with deterministic source coordinates:

```json
{
  "files_scanned": 313,
  "summary": {
    "total_entitlements": 10,
    "by_provider": {
      "AWS": 10
    }
  },
  "entitlements": [
    {
      "provider": "AWS",
      "resource": "secretsmanager",
      "operation": "get_secret_value",
      "file": "python-example-telemetry-opensearch-extension/python-example-telemetry-opensearch-extension/telemetry_dispatcher.py",
      "line": 19,
      "column": 19,
      "method": "boto3.client('secretsmanager').get_secret_value",
      "signature": "sm_client.get_secret_value(SecretId=os.getenv('AUTH_SECRET'))",
      "import_path": "boto3.client('secretsmanager')"
    },
    {
      "provider": "AWS",
      "resource": "s3",
      "operation": "put_object",
      "file": "python-example-logs-api-extension/extensions/logs_api_http_extension.py",
      "line": 84,
      "column": 16,
      "method": "boto3.client('s3').put_object",
      "signature": "s3_client.put_object(Bucket=bucket_name, Key=key, Body=data)",
      "import_path": "boto3.client('s3')"
    }
  ]
}
```

### Versioned Access-Request & Entitlement Contract (`cce-access-request/v1`)

For downstream policy pipelines, ticketing systems, or Open Policy Agent (OPA) gates, `cce access-request` condenses raw call sites into a commit-bound `cce-access-request/v1` document:

```json
{
  "schema": "cce-access-request/v1",
  "service": "payments-api",
  "commit": "b8b64353a850fb313638d33d0eade1e6d89ad2e4",
  "lens_sha256": "ffe3e900c475e3a6f2211052a30da6041e882dd01eb1ed01415e8893220bd984",
  "operations": [
    {
      "provider": "AWS",
      "resource": "secretsmanager",
      "operation": "get_secret_value",
      "call_site_count": 2,
      "mapping_source": "catalog_mapped"
    },
    {
      "provider": "AWS",
      "resource": "s3",
      "operation": "put_object",
      "call_site_count": 2,
      "mapping_source": "catalog_mapped"
    },
    {
      "provider": "TECH_DEBT",
      "resource": "requests",
      "operation": "get",
      "call_site_count": 1,
      "mapping_source": "custom_lens"
    }
  ]
}
```

Notice what this contract gives a reviewer or automated policy engine:
- **Zero empty operations:** Every entry is validated (`[.operations[] | select((.operation // "") == "")] | length == 0`).
- **Cryptographic commit and mapper provenance:** Both the Git `commit` and the active custom lens SHA-256 (`lens_sha256`) are stamped into the artifact.
- **Explicit mapping provenance (`mapping_source`):** Distinguishes verified built-in catalog rules (`catalog_mapped`) from organization lens rules (`custom_lens`) and heuristic fallback matches (`sdk_inferred`).

---

## 3. Five Supply-Chain Guardrails for High-Trust E-SBOMs

If an E-SBOM is going to serve as a security control in CI/CD—rather than another advisory dashboard that teams ignore—it must enforce five engineering invariants.

### Guardrail 1: Strict Fail-Closed Policy Derivation (Never Guess Permissions into Roles)

A critical distinction in `cce-action` is separating **evidence reporting** from **role synthesis**:

- When generating `scan.json` and `esbom.json`, you want **maximum recall**: even if an SDK method is only heuristically matched (`sdk_inferred`), it belongs in the evidence report so a human engineer knows the call site exists.
- When exporting an IAM or RBAC role definition (`gcp-iam.yaml` for GCP custom roles or `azure-rbac.json` for Azure custom roles), guessing is dangerous. Publishing an inferred permission can silently over-privilege a role or produce an invalid role definition; silently dropping the unmapped call produces a broken partial role that fails at runtime.

Therefore, `stackgenhq/cce-action` executes `cce policy export` in **strict catalog mode** (never passing `--allow-inferred`):

```bash
# Inside stackgenhq/cce-action scripts/run-scan.sh:
# Strict mode: if ANY entitlement for GCP or Azure requires an sdk_inferred
# permission, the role export for that provider fails closed and removes
# any partial output file, while preserving scan.json and esbom.json.
cce policy export "$report_path" --format gcp-iam --provider GCP -o "${output_dir}/gcp-iam.yaml"
cce policy export "$report_path" --format azure-rbac --provider AZURE -o "${output_dir}/azure-rbac.json"
cce policy export "$report_path" --format esbom -o "${output_dir}/esbom.json"
```

We verify this invariant in CI (`tests/strict-policy-export.sh`) across five deterministic cases:
1. **`unknown-gcp` (`DefinitelyUnknown` operation):** `scan.json` and `esbom.json` succeed; `gcp-iam.yaml` is **not** emitted and `gcp-iam-path` is empty.
2. **`mixed-gcp` (valid `storage.Get` + unknown `DefinitelyUnknown`):** Even though `storage.objects.get` is catalog-mapped, the presence of one unverified operation causes the entire GCP role export to **fail closed** rather than emit a partial role.
3. **`catalog-gcp` (all operations catalog-mapped):** Emits `gcp-iam.yaml` containing `storage.objects.get`.
4. **`mixed-azure` (valid `getBlobClient` + unknown operation):** Fails closed; no partial Azure RBAC JSON is published.
5. **`catalog-azure` (all operations catalog-mapped):** Emits `azure-rbac.json` containing `Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read`.

### Guardrail 2: Content-Addressed Custom Lenses (`--mapper-sha256`)

Real enterprise codebases rarely call raw `boto3` or `aws-sdk-go-v2` directly in every microservice; platform teams wrap cloud clients inside internal SDKs (for example, `internal/platform/secretstore` or `acme.cloud.BlobStore`).

CCE maps internal wrappers through declarative YAML **lenses** (`--mapper-file`). From a supply-chain perspective, however, **a lens is security-critical code**: an attacker or misconfigured remote URL that alters a lens could suppress detection of privileged calls.

To close that vector:
- **Repository-local lenses** are hashed with SHA-256 before execution and passed via `--mapper-file "$lens" --mapper-sha256 "$actual_sha"`, exporting `lens-file-sha256` as a verifiable step output.
- **Remote lenses** must use `https://` and **require** an explicit `lens-sha256` input. Unpinned remote lenses or digest mismatches fail closed before any YAML rules are parsed.
- **`lens-required: true`** runs a baseline scan without the lens and diffs it against the lensed scan (`cce diff baseline.json scan.json --mode tuple`), failing the build if the custom lens adds zero unique `(provider, resource, operation)` mappings.

### Guardrail 3: Deterministic Lens Regression Gates (Gate 0 / `cce lens verify`)

When a platform engineering team maintains an organization-wide lens repository, how do they prove that a PR adding support for a new wrapper did not accidentally break existing AWS, GCP, or Azure rules?

`cce lens verify` (exposed as `stackgenhq/cce-action/lens-verify@v1` and `.github/workflows/lens-verify.yml@v1`) implements **Gate 0**:

```yaml
jobs:
  lens-gate:
    uses: stackgenhq/cce-action/.github/workflows/lens-verify.yml@v1
    with:
      fixture: testdata/lens-fixture
      current: current.yaml
      candidate: candidate.yaml
      language: PYTHON
```

Gate 0 scans a pinned fixture tree with both `current.yaml` and `candidate.yaml`, computes the tuple delta, outputs `verdict` (`ok` or `regression`), `newly-mapped-count`, and `regressed-count`, and uploads the machine-readable verdict artifact **even when the step exits non-zero on a regression**.

### Guardrail 4: Pull-Request Cloud API Diff Gates (`pr-review.yml`)

An E-SBOM becomes actionable for developers when entitlement drift is reviewed on the pull request that introduced it—not three weeks later during a security audit.

The reusable PR review workflow (`stackgenhq/cce-action/.github/workflows/pr-review.yml@v1`):
1. Checks out both the PR base worktree and the PR head worktree.
2. Runs CCE against both revisions (using the same pinned lens).
3. Computes JSON and policy Markdown diffs (`added-count`, `removed-count`).
4. Publishes a paginated sticky PR comment, uploads Static Analysis Results Interchange Format (SARIF) findings to GitHub Code Scanning, and enforces `fail-new: true` when strict gating is enabled (while safely skipping comment/SARIF writes on untrusted fork PRs).

### Guardrail 5: Explicit Static-vs-Runtime Trust Boundaries

A credible specification must state clearly what static code analysis **cannot** do:
- **Static AST analysis does not resolve runtime-constructed resource Amazon Resource Names (ARNs)** (such as bucket names read from environment variables or dynamic plugin reflection).
- **An empty E-SBOM (`entitlement-count == 0`) is not proof that a binary uses zero cloud permissions** if the code shells out to external binaries or uses unmapped custom wrappers without a lens.
- **Static entitlements are candidate operations, not effective permissions** after evaluating AWS Service Control Policies (SCPs), IAM permission boundaries, resource policies, or Kubernetes Workload Identity bindings.

---

## 4. Proposed Section for the CNCF TAG Security Whitepaper

Below is the structured proposal for **CNCF TAG Security (`github.com/cncf/tag-security`)** under the *AI Agent Security / Software Supply Chain & Cloud Entitlements* track.

### 4.1 Problem Statement: The Authorization Gap in Cloud-Native Supply Chains

Current cloud-native supply chain standards validate **artifact integrity** (SLSA, Sigstore) and **package composition** (SPDX, CycloneDX), but omit **declared cloud capability intent**. As autonomous AI coding agents and tool-using runtime agents accelerate code generation, workloads frequently acquire new cloud SDK calls inside pre-existing library dependencies. Without a standardized, commit-bound **Entitlement SBOM (E-SBOM)**, organizations cannot deterministically diff cloud capability expansion during code review or reconcile granted IAM policies against source-code evidence.

### 4.2 The Three-Plane Cloud Entitlement Verification Triad

CNCF TAG Security should define cloud entitlement governance across three distinct, measurable planes:

$$\begin{aligned}
\text{Plane A (Static E-SBOM)} &= \text{Cloud API operations statically referenced in source AST at commit } c \\
\text{Plane B (Granted Policy)} &= \text{Cloud IAM / RBAC permissions granted to the workload identity in IaC} \\
\text{Plane C (Runtime Audit)} &= \text{Cloud API operations observed in production audit logs over window } W
\end{aligned}$$

Evaluating set differences across these three planes yields three high-signal security invariants:

| Set Difference | Condition | Meaning & Automated Remediation |
|---|---|---|
| **Over-Privileged Drift** | $$\text{Plane B} \setminus \text{Plane A} \neq \emptyset$$ | The IAM role / ServiceAccount grants permissions that **no line of source code in the deployed commit can call**. Candidate for automated least-privilege pruning. |
| **Dormant / Failover Code Paths** | $$\text{Plane A} \setminus \text{Plane C} \neq \emptyset$$ | Source code contains SDK calls (e.g., disaster-recovery failover or error handlers) that did not execute during runtime window $$W$$. Explaining why **CloudTrail-only right-sizing breaks failover paths** unless cross-checked against Plane A! |
| **Shadowed Call or Runtime Compromise** | $$\text{Plane C} \setminus \text{Plane A} \neq \emptyset$$ | The running container invoked a Cloud API operation that **does not appear anywhere in its Static E-SBOM**. Indicates either an unmapped dynamic wrapper (requiring a custom lens) or active runtime credential exploitation / post-exploitation lateral movement. |

Look closely at the second row ($$\text{Plane A} \setminus \text{Plane C}$$). Many commercial Cloud Infrastructure Entitlement Management (CIEM) tools rely exclusively on 30-to-90-day runtime CloudTrail logs (Plane C) to recommend IAM policy pruning. When an automated CIEM prunes an unused permission that exists in the service's disaster-recovery or quarterly reconciliation code path (Plane A), the next failover incident crashes with `AccessDenied`. **Combining Plane A (Static E-SBOM) with Plane C (Runtime Audit) prevents blind runtime pruning from breaking cold recovery paths.**

### 4.3 Recommended CNCF E-SBOM Maturity Levels

| Maturity Level | Supply Chain Control | Verification Mechanism |
|---|---|---|
| **Level 1: Visibility (Baseline Inventory)** | Generate a commit-stamped `esbom.json` and call-site report on every default-branch build. | CI workflow (`stackgenhq/cce-action@v1`) archiving E-SBOM alongside SPDX/CycloneDX artifacts. |
| **Level 2: Governance (PR Drift & Fail-Closed Roles)** | Diff E-SBOMs on every pull request; require human review or `cce-access-request/v1` approval when $$\text{E-SBOM}_{\text{head}} \setminus \text{E-SBOM}_{\text{base}} \neq \emptyset$$. Disallow `--allow-inferred` in automated role synthesis. | Reusable PR workflow (`pr-review.yml@v1`), SARIF code-scanning alerts, and strict policy export tests. |
| **Level 3: Attested & Reconciled (Enterprise / AI Agent Scale)** | Content-pin all organization wrapper lenses (`--mapper-sha256`), gate lens changes with Gate 0 fixture verification (`cce lens verify`), attach signed E-SBOM attestations to container images, and continuously reconcile Plane A vs. Plane B vs. Plane C. | In-toto / Sigstore E-SBOM attestation + OPA admission control comparing image E-SBOM against Kubernetes ServiceAccount / IRSA / Pod Identity grants. |

---

## 5. Drop-In Implementation with `stackgenhq/cce-action@v1`

[`StackGen CCE Scan`](https://github.com/marketplace/actions/stackgen-cce-scan) is published on the GitHub Marketplace (`stackgenhq/cce-action@v1`, pinned release `@v0.3.1`) and runs on standard Linux runners with zero account setup and field diagnostics disabled by default.

### Workflow 1: Continuous E-SBOM & Strict Policy Export on Push

Create `.github/workflows/cce-esbom.yml`:

{% raw %}
```yaml
name: CCE E-SBOM
on:
  push:
    branches: [main]
permissions:
  contents: read
  packages: read

jobs:
  esbom:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Generate Cloud API E-SBOM and strict policy drafts
        id: cce
        uses: stackgenhq/cce-action@v1
        with:
          language: AUTO
          filter: cloud
          export-policies: true
          scan-timeout: "300"

      - name: Upload E-SBOM and policy artifacts
        uses: actions/upload-artifact@v4
        with:
          name: cce-esbom-${{ github.sha }}
          path: |
            ${{ steps.cce.outputs.report-path }}
            ${{ steps.cce.outputs.esbom-path }}
            ${{ steps.cce.outputs.aws-iam-path }}
            ${{ steps.cce.outputs.gcp-iam-path }}
            ${{ steps.cce.outputs.azure-rbac-path }}
```
{% endraw %}

### Workflow 2: Pull-Request Cloud API Drift Review + IAM Access Request

Create `.github/workflows/cce-pr-review.yml`:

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
  cloud-api-diff:
    uses: stackgenhq/cce-action/.github/workflows/pr-review.yml@v1
    with:
      language: AUTO
      filter: all
      lens: .cce/platform-wrappers.yaml
      fail-new: false

  access-request:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Build commit-pinned cce-access-request/v1 artifact
        uses: stackgenhq/cce-action/access-request@v1
        with:
          service: ${{ github.event.repository.name }}
          lens: .cce/platform-wrappers.yaml
```
{% endraw %}

---

## Related

- **[StackGen CCE Scan on GitHub Marketplace (`stackgenhq/cce-action@v1`)](https://github.com/marketplace/actions/stackgen-cce-scan)** — Composite actions and reusable workflows for E-SBOMs, PR diffs, access requests, quickstart bundles, and Lens Gate 0
- **[CCE Action Developer Guide](https://stackgenhq.github.io/cce-action/)** and **[CCE CLI Documentation](https://appcd-dev.github.io/cce/)**
- **[The Agent Wrote the Code. Least Privilege Is Still Your Job](/blog/coding-agent-least-privilege-cce/)** — Why AI coding agents accelerate privilege drift and why dumping whole repositories into an LLM is not an authorization strategy
- **[You Vibe-Coded the AWS Calls — Do You Know What IAM Permissions You Actually Need?](/blog/cce-cloud-entitlements/)** — CLI walkthrough of `cce` on `kubernetes-sigs/external-dns`
- **[Authorize AI Agent Tool Calls with Open Policy Agent (OPA)](/blog/authorize-ai-agent-tool-calls-opa/)** — Governing the runtime agent tool-execution plane alongside application cloud entitlements
