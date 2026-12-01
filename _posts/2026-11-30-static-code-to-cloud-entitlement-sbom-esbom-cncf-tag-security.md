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

As the Cloud Native Computing Foundation (CNCF) Technical Advisory Group for Security ([`github.com/cncf/tag-security`](https://github.com/cncf/tag-security)) expands its guidance on **AI Agent Security, Software Supply Chain Security, and Cloud Entitlements**, we need a supply-chain artifact that bridges source code and cloud Identity and Access Management (IAM)[^1][^2].

This post lays out the technical specification and practical implementation for **Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)**—grounded in open-source static analysis with [StackGen Code Context Engine (`cce`)](https://appcd-dev.github.io/cce/) and the [StackGen CCE Scan GitHub Action (`stackgenhq/cce-action@v1`)](https://github.com/marketplace/actions/stackgen-cce-scan)—and provides a complete, drop-in whitepaper section formatted directly to **CNCF TAG Security's [Authoring Guidelines](https://github.com/cncf/tag-security/blob/main/community/publications/authoring-guidelines.md), [Cloud Native Security Whitepaper v2 (CNSWP v2)](https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md), and [Software Supply Chain Best Practices v2 (SSCBPv2)](https://github.com/cncf/tag-security/blob/main/community/working-groups/supply-chain-security/supply-chain-security-paper-v2/SSCBPv2.md)**.

> **Live Reference Implementation & Sample Repositories ([`github.com/Code-Context-Engine`](https://github.com/Code-Context-Engine)):**
> - **Interactive E-SBOM Portal:** [`https://code-context-engine.github.io/`](https://code-context-engine.github.io/) ([source repo](https://github.com/Code-Context-Engine/code-context-engine.github.io))
> - **Sample E-SBOM & Three-Plane Demo Repo:** [`https://github.com/Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo)
> - **Live Pull Request #1 Cloud API Diff (`+4 / −0` with `0` Package SBOM diff):** [`https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1`](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)
> - **GitHub Marketplace Action:** [`https://github.com/marketplace/actions/stackgen-cce-scan`](https://github.com/marketplace/actions/stackgen-cce-scan) (`stackgenhq/cce-action@v1`)

**Key takeaways**

- **Package SBOMs measure library presence; E-SBOMs measure cloud capability intent.** Knowing a container ships `boto3` or `aws-sdk-go-v2` tells an auditor nothing about whether the binary calls `s3:GetObject` or `iam:PassRole` (**Table 1**).
- **An E-SBOM binds normalized `(provider, resource, operation)` tuples to commit-pinned source receipts.** Every entry records the exact file, line, column, resolved method, call signature, and mapping provenance (`catalog_mapped`, `custom_lens`, or `sdk_inferred`).
- **Separate comprehensive evidence from strict policy generation.** Emit the cloud-neutral `esbom.json` and `cce-access-request/v1` artifacts unconditionally for review, but **fail closed** (no `--allow-inferred`) when exporting Google Cloud Platform (GCP) IAM (`gcp-iam.yaml`) or Microsoft Azure role-based access control (`azure-rbac.json`) roles if any operation lacks an exact catalog mapping.
- **Treat custom mapping lenses as supply-chain code.** Pin custom lenses by SHA-256 digest (`--mapper-sha256`) and gate lens edits with deterministic fixture regression verification (`cce lens verify` / Gate 0).
- **Follow the CNCF TAG Security Structural Model (`Develop` → `Distribute` → `Deploy` → `Runtime`).** Reconcile **Static E-SBOM (Plane A)** against **Granted IAM/IaC Policy (Plane B)** and **Runtime Cloud Audit Logs (Plane C)** across the SSCBPv2 stages (**Source Code**, **Materials**, **Build Pipelines**, **Artifacts**, **Deployments**), mapped to NIST SSDF v1.1 (**Table 5**).
{: .key-takeaways}

---

![Figure 1: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) in the CNCF Security Structural Model (Develop, Distribute, Deploy, Runtime) and SSCBPv2 Stages](/assets/images/diagrams/go-agents/static-code-to-cloud-esbom-architecture.svg)
*Figure 1: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) mapped across the CNCF Cloud Native Security Whitepaper v2 lifecycle phases (`Develop` → `Distribute` → `Deploy` → `Runtime`) and Software Supply Chain Best Practices v2 (`Source Code`, `Materials`, `Build Pipelines`, `Artifacts`, `Deployments`).*

---

## 1. The Package SBOM Blind Spot in Cloud Native and AI-Assisted Repos

Modern cloud-native supply chain frameworks—including Supply-chain Levels for Software Artifacts (SLSA)[^3], SPDX, CycloneDX, and Vulnerability Exploitability eXchange (VEX)—excel at answering three questions:

1. **Provenance (SLSA):** *Who built this artifact, from which commit, on which builder?*
2. **Dependency Inventory (SPDX / CycloneDX):** *Which packages and versions are compiled or bundled into this artifact?*
3. **Vulnerability Reachability (f-SBOM / VEX):** *Does the code reach a function affected by a Common Vulnerabilities and Exposures (CVE) advisory?*

None of those three artifacts answers the authorization question that every platform and security team faces before deployment (**Table 1**):

> **Which cloud application programming interface (API) operations does this commit intend to call, and did this pull request expand the workload's cloud privilege perimeter?**

*Table 1: Comparison of Cloud-Native Supply Chain Metadata Artifacts and Cloud Capability Drift Detection.*

| Supply Chain Artifact | CNCF / Industry Standard | Granularity | Example Record | Detects New `sts:AssumeRole` Call in Existing SDK? |
|---|---|---|---|---|
| **Package SBOM** | SPDX / CycloneDX | Module / Package | `pkg:pypi/boto3@1.35.0` | **No** (`requirements.txt` unchanged) |
| **Function SBOM / VEX** | f-SBOM / OpenVEX | Library Symbol | `urllib3.PoolManager.urlopen` | **No** (tracks CVE reachability, not cloud APIs) |
| **Build Provenance** | SLSA / in-toto | Build Invocation | `https://slsa.dev/provenance/v1` | **No** (attests builder identity, not SDK calls) |
| **IaC Policy Scan** | OPA / Checkov / tfsec | Terraform / OpenTofu | `aws_iam_role_policy` allows `s3:*` | **No** (scans granted policy, not application code) |
| **Entitlement SBOM (E-SBOM)** | Proposed (`esbom.json` / `cce-access-request/v1`) | Cloud API Call Site | `("AWS", "sts", "assume_role")` at `auth/federation.py:42` | **Yes** (fails PR diff gate on newly added tuple) |

This gap becomes acute when teams adopt AI coding assistants and autonomous repo agents[^4][^5]. As detailed in [The Agent Wrote the Code. Least Privilege Is Still Your Job](/blog/coding-agent-least-privilege-cce/), coding agents reduce the marginal cost of wiring a new cloud SDK call to near zero. When a deployment subsequently fails with `AccessDenied`, engineers under delivery pressure frequently widen the workload's role to `s3:*` or `secretsmanager:*` because there is no machine-readable contract linking the commit to the exact operations its source tree references.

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

To make this proposal immediately usable by **CNCF TAG Security (`github.com/cncf/tag-security`)**, the section below is structured to follow the official [CNCF TAG Security Authoring Guidelines](https://github.com/cncf/tag-security/blob/main/community/publications/authoring-guidelines.md), the **4-Phase Cloud Native Lifecycle Model (`Develop` → `Distribute` → `Deploy` → `Runtime`)** from the [*Cloud Native Security Whitepaper v2*](https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md)[^1], and the **Personas / 5-Stage Supply Chain Reference (`Source Code`, `Materials`, `Build Pipelines`, `Artifacts`, `Deployments and Distribution`)** from [*Software Supply Chain Best Practices v2 (SSCBPv2)*](https://github.com/cncf/tag-security/blob/main/community/working-groups/supply-chain-security/supply-chain-security-paper-v2/SSCBPv2.md)[^2].

---

### Executive Summary

#### Purpose

This section defines **Static Code-to-Cloud Entitlement Software Bills of Materials (E-SBOMs)** as a cloud-native supply chain metadata artifact that inventories the cloud application programming interface (API) operations an application or artificial intelligence (AI) agent workload references in source code, binds those operations to verifiable source-code coordinates and commit digests, and enables continuous least-privilege verification across build, deployment, and runtime environments.

#### Problem Analysis

Modern cloud-native supply chain controls verify artifact provenance (SLSA, in-toto)[^3][^6] and package dependencies (SPDX, CycloneDX), yet remain blind to **declared cloud capability intent**. Because multi-service cloud SDKs (such as `aws-sdk-go-v2`, `boto3`, `@azure/storage-blob`, and `google-cloud-storage`) are typically present in a service's baseline dependency tree, human developers and AI coding agents can introduce high-privilege cloud API calls (for example, secret retrieval, key decryption, or cross-account role assumption) without modifying package manifests. Package SBOM diffs report zero change while the workload's cloud blast radius expands.

---

### Scope

This proposal covers:
- Static AST extraction of cloud SDK and internal wrapper call sites into normalized `(provider, resource, operation)` entitlement tuples (**Figure 1**).
- Content-addressed pinning (`SHA-256`) and regression verification (**Gate 0**) of custom mapping rules (**lenses**) used to resolve organization-specific SDK facades.
- Fail-closed role derivation boundaries between comprehensive evidence inventories (`esbom.json`, `cce-access-request/v1`) and cloud provider role definitions (`aws-iam`, `gcp-iam`, `azure-rbac`).
- Reconciliation of **Static E-SBOMs (Plane A)** against **Granted IAM/RBAC Policies (Plane B)** and **Runtime Cloud Audit Telemetry (Plane C)**.

#### Out of Scope / Non-Goals

In alignment with SSCBPv2[^2], the following topics are outside the scope of a Static Code-to-Cloud E-SBOM specification:
- **Runtime dynamic analysis and eBPF syscall tracing:** Static E-SBOMs inventory source-level API intent, not runtime kernel or network execution.
- **Effective cloud permission calculation:** Static E-SBOMs do not evaluate cloud provider Service Control Policies (SCPs), permission boundaries, session policies, or cross-account resource policies.
- **Sandboxing of the AI coding agent's own host or Model Context Protocol (MCP) tool calls:** Agent runtime tool authorization is a separate privilege plane from the cloud permissions required by the application code the agent produces[^4][^5].

#### Assumptions and Shared Responsibility

- Workloads are built from version-controlled source trees via automated build pipelines that emit immutable build metadata.
- Security teams and platform operators share responsibility with application developers: automation extracts deterministic call-site evidence from source, while human reviewers and policy-as-code engines scope target resource identifiers (such as ARNs) and deployment conditions.

#### Projects and Products

Where possible, this section references CNCF open-source projects (such as [in-toto](https://in-toto.io/)[^6], [Open Policy Agent (OPA)](https://www.openpolicyagent.org/), and [Argo CD](https://argo-cd.readthedocs.io/)) alongside open-source community tools (such as [Sigstore](https://www.sigstore.dev/), [Syft](https://github.com/anchore/syft), [tree-sitter](https://tree-sitter.github.io/tree-sitter/), [StackGen CCE](https://appcd-dev.github.io/cce/), and [OpenTofu](https://opentofu.org/)). Per CNCF TAG Security policy[^2], all tool references are provided strictly as real-world implementation examples and do not constitute an endorsement of any project or commercial product by the CNCF.

---

### Part 1: Audience, Personas, and Assurance Environments

Following the persona model of *Software Supply Chain Best Practices v2*[^2], **Table 2** defines how each cloud-native supply chain persona produces, verifies, or consumes E-SBOMs across **Low**, **Moderate**, and **High** risk environments.

*Table 2: CNCF Supply Chain Personas and E-SBOM Responsibilities (Aligned with SSCBPv2 Part 1).*

| Persona (SSCBPv2) | Primary E-SBOM Question | Where to Start (Low / Moderate Risk) | Advanced Practice (High Risk / Regulated) |
|---|---|---|---|
| **Developer & AI Coding Agent Operator** | *Did my commit or agent session add new cloud API dependencies?* | Run local `cce` or inspect the sticky PR diff comment before requesting merge. | Attach a commit-pinned `cce-access-request/v1` artifact to every PR that introduces a new `(provider, resource, operation)` tuple. |
| **Producer's Security Team** | *Are newly introduced cloud operations reviewed, and are internal SDK wrappers mapped accurately?* | Enable SARIF code-scanning alerts for new cloud entitlements on pull requests. | Maintain SHA-256-pinned organization lenses (`--mapper-sha256`) gated by deterministic **Gate 0** fixture regression tests (`cce lens verify`). |
| **Ops & Platform Teams Building Supply Chain Infrastructure** | *Can we automate least-privilege IAM/RBAC role drafts without publishing guessed permissions?* | Archive `esbom.json` in CI alongside SPDX/CycloneDX SBOMs on every build. | Enforce strict fail-closed role derivation (no `--allow-inferred`) and require OPA pre-flight verification before applying Terraform/OpenTofu IAM changes. |
| **Security Team of Consumer (Verifier)** | *What cloud capabilities does this upstream workload or agent plugin require before we deploy it?* | Inspect the published `esbom.json` before granting Kubernetes `ServiceAccount` or cloud workload identity bindings. | Verify signed in-toto E-SBOM attestations against organizational admission policy prior to cluster deployment. |
| **Compliance-Focused / CISO** | *Can we prove to auditors that granted cloud roles match code intent and NIST SSDF controls?* | Track repository E-SBOM coverage and PR entitlement drift metrics. | Continuously reconcile Static E-SBOMs (Plane A), Granted IAM Policies (Plane B), and Runtime Audit Logs (Plane C) to eliminate unused privilege (**Table 3**). |

---

### Part 2: Concepts — Extending Supply Chain Metadata with E-SBOMs

In SSCBPv2 (*Part 2 > Concepts > Metadata*)[^2], supply chain security relies on three complementary metadata primitives: **SBOM** (component inventory), **VEX** (vulnerability exploitability status), and **Attestations** (signed in-toto claims about supply chain steps).

#### Entitlement SBOM (E-SBOM)

An **Entitlement SBOM (E-SBOM)** extends supply chain metadata from *what libraries are linked* to *which external cloud capabilities are invoked*. A conforming Static Code-to-Cloud E-SBOM MUST record:
1. **Artifact & Source Binding:** Repository identifier, canonical commit digest (`SHA`), and analysis scope (`files_scanned`, language).
2. **Normalized Capability Tuples:** Provider namespace (`AWS`, `GCP`, `AZURE`, `OCI`, or custom organization namespaces), service/resource type, and canonical operation identifier.
3. **Verifiable Call-Site Receipts:** Source file path, line, column, resolved symbol/method, and call expression signature.
4. **Mapper Provenance & Integrity Digest:** Whether each tuple was derived via a verified built-in catalog (`catalog_mapped`), a content-pinned organization lens (`custom_lens` with `lens_sha256`), or heuristic inference (`sdk_inferred`).

#### The Three-Plane Cloud Entitlement Verification Triad

To bridge build-time supply chain metadata and runtime cloud security (*CNSWP v2: Develop, Distribute, Deploy, Runtime*[^1]), organizations SHOULD evaluate cloud entitlements across three planes (**Figure 1**, Panel 4):

$$\begin{aligned}
\text{Plane A (Static E-SBOM)} &= \text{Cloud API operations statically referenced in source AST at commit } c \\
\text{Plane B (Granted Policy)} &= \text{Cloud IAM / RBAC permissions granted to the workload identity in IaC} \\
\text{Plane C (Runtime Audit)} &= \text{Cloud API operations observed in production audit logs over window } W
\end{aligned}$$

Evaluating set differences across these three planes yields three operational invariants (**Table 3**):

*Table 3: The Three-Plane Cloud Entitlement Verification Triad and Drift Remediation Equations.*

| Set Difference | Condition | Security Interpretation & Recommended Action |
|---|---|---|
| **Over-Privileged IAM Drift** | $$\text{Plane B} \setminus \text{Plane A} \neq \emptyset$$ | The cloud role or Kubernetes Workload Identity grants permissions that **no source call site in commit $$c$$ references**. Prune unused permissions in IaC before or during deployment. |
| **Dormant / Failover Code Paths** | $$\text{Plane A} \setminus \text{Plane C} \neq \emptyset$$ | Source code references cloud operations (e.g., disaster-recovery failover, break-glass backup, or rare error handlers) that did not fire during runtime window $$W$$. **Prevents naive CloudTrail-only CIEM right-sizing from breaking cold failover paths.** |
| **Unmapped Wrapper or Runtime Compromise** | $$\text{Plane C} \setminus \text{Plane A} \neq \emptyset$$ | The running workload invoked a Cloud API operation absent from its Static E-SBOM. Indicates either an unmapped reflection/wrapper call (requiring a custom lens rule) or active credential abuse / post-exploitation lateral movement. |

---

### Part 3: Best Practices Reference (CNSWP v2 Lifecycle & SSCBPv2 Stages)

Following the control taxonomy of *Software Supply Chain Best Practices*[^2], the recommendations below are organized across the five supply chain stages (**Source Code**, **Materials**, **Build Pipelines**, **Artifacts**, and **Deployments and Distribution**), aligned with the four *Cloud Native Security Whitepaper v2* lifecycle phases (**Develop**, **Distribute**, **Deploy**, **Runtime**)[^1] and tagged by assurance tier (**Low Risk**, **Moderate Risk**, **High Risk**).

#### Stage 1: Source Code (`CNSWP v2: Develop`)

##### Automation: Scan source code for cloud entitlement drift on every pull request `[Low Risk]` `[Moderate Risk]` `[High Risk]`
Run static AST entitlement extraction on both the base and head revisions of every pull request (`cce diff`). Surface newly added `(provider, resource, operation)` tuples in code review via pull-request annotations and SARIF findings before merge.

##### Verification: Enforce independent review on cloud capability expansion `[Moderate Risk]` `[High Risk]`
When a pull request introduces new cloud write, delete, key-management, secret-access, or identity-assumption operations ($$\text{E-SBOM}_{\text{head}} \setminus \text{E-SBOM}_{\text{base}} \neq \emptyset$$), require explicit approval from a designated security or platform reviewer (`CODEOWNERS` or branch ruleset) supported by a commit-bound `cce-access-request/v1` receipt.

#### Stage 2: Materials (`CNSWP v2: Develop / Distribute`)

##### Verification: Pin custom SDK mapping lenses by cryptographic digest `[Moderate Risk]` `[High Risk]`
Treat declarative mapping lenses (`--mapper-file`) that resolve internal platform SDKs or custom facades as security-critical supply chain materials. Compute and record the `SHA-256` digest of repository-local lenses (`lens-file-sha256`), and fail closed if a remote HTTPS lens lacks an explicit `--mapper-sha256` pin or fails digest verification.

##### Automation: Gate organization lens changes with deterministic fixture verification (Gate 0) `[Moderate Risk]` `[High Risk]`
Execute automated regression verification (`cce lens verify`) against a golden fixture corpus on every modification to an organization lens. Fail the pipeline if any previously mapped cloud operation regresses (`regressed-count > 0`), and archive the machine-readable verdict artifact for audit review.

#### Stage 3: Build Pipelines (`CNSWP v2: Distribute`)

##### Controlled Environments: Extract E-SBOMs via deterministic AST parsing without external model exfiltration `[Low Risk]` `[Moderate Risk]` `[High Risk]`
Execute E-SBOM generation inside isolated build workers using deterministic syntax parsers (such as tree-sitter) rather than probabilistic LLM prompts. Disable external telemetry or unmapped-signature diagnostics by default (`diagnostics: false`) in production build pipelines.

##### Automation: Fail closed on inferred permissions during automated role synthesis `[Moderate Risk]` `[High Risk]`
Never pass heuristic inference flags (`--allow-inferred`) when synthesizing deployable cloud role definitions (such as GCP custom roles or Azure RBAC roles) in CI/CD. If any detected entitlement in the scan report cannot be mapped to a verified catalog permission, abort role emission for that provider and route the E-SBOM to human review.

#### Stage 4: Artifacts (`CNSWP v2: Distribute`)

##### Verification: Bind E-SBOMs to build artifacts via signed in-toto attestations `[High Risk]`
Package the cloud-neutral `esbom.json` and `cce-access-request/v1` metadata alongside SPDX/CycloneDX package SBOMs and attach them to the immutable container image digest using signed [in-toto](https://in-toto.io/)[^6] attestations (for example, via Sigstore Cosign or GitHub Artifact Attestations), recording the exact `commit` and `lens_sha256` used during extraction.

#### Stage 5: Deployments and Distribution (`CNSWP v2: Deploy & Runtime`)

##### Verification: Enforce pre-flight admission policies comparing E-SBOMs against granted workload identities `[Moderate Risk]` `[High Risk]`
At deployment time (`Deploy` pre-flight check), evaluate the artifact's attested E-SBOM against the target Terraform/OpenTofu IAM role, AWS IAM Roles for Service Accounts (IRSA), EKS Pod Identity, GCP Workload Identity, or Azure Managed Identity using a policy engine (such as OPA). Block or flag deployments where granted permissions exceed declared E-SBOM operations ($$\text{Plane B} \setminus \text{Plane A} \neq \emptyset$$).

##### Automation: Continuously reconcile runtime cloud audit logs against attested E-SBOMs `[High Risk]`
In the `Runtime` phase, correlate production cloud audit telemetry (AWS CloudTrail, GCP Cloud Audit Logs, Azure Activity Logs) with the deployed container's attested E-SBOM. Alert security operations on any runtime API invocation absent from Plane A ($$\text{Plane C} \setminus \text{Plane A} \neq \emptyset$$) as either an unmapped dynamic call path or a potential credential compromise.

*Table 4: CNCF E-SBOM Adoption Maturity Model Across Risk Environments.*

| Assurance Tier (SSCBPv2) | Lifecycle Coverage (CNSWP v2) | Required Supply Chain Controls | Verification Artifacts |
|---|---|---|---|
| **Level 1: Baseline Visibility (`Low Risk`)** | `Develop` → `Distribute` | Deterministic CI scan on default branch; archive call-site JSON and cloud-neutral E-SBOM alongside package SBOMs. | `scan.json`, `esbom.json` |
| **Level 2: PR Governance & Strict Roles (`Moderate Risk`)** | `Develop` → `Distribute` → `Deploy` | PR base-vs-head entitlement diffing; SARIF code-scanning alerts; SHA-256 lens pinning; strict fail-closed IAM/RBAC role exports (no `--allow-inferred`). | `pr-review` diff, `SARIF`, `cce-access-request/v1`, strict `aws-iam.json` / `gcp-iam.yaml` / `azure-rbac.json` |
| **Level 3: Attested & Reconciled (`High Risk`)** | `Develop` → `Distribute` → `Deploy` → `Runtime` | Gate 0 lens regression verification (`cce lens verify`); signed in-toto E-SBOM image attestations; OPA pre-flight check ($$\text{Plane B} \setminus \text{Plane A}$$); runtime audit reconciliation ($$\text{Plane C} \setminus \text{Plane A}$$). | `verdict.json`, signed in-toto E-SBOM attestation, OPA admission verdict, runtime drift alerts |

---

### Appendix: NIST SSDF v1.1 (SP 800-218) Mapping

To align directly with the *Cloud Native Security Whitepaper v2* Appendix (*SSDF v1.1 Mapping*)[^1][^7], **Table 5** maps each Static Code-to-Cloud E-SBOM lifecycle control to the National Institute of Standards and Technology (NIST) Secure Software Development Framework (SSDF) v1.1 (SP 800-218) practices and tasks.

*Table 5: Mapping of Static Code-to-Cloud E-SBOM Controls to NIST SSDF v1.1 (SP 800-218) across the CNSWP v2 Lifecycle.*

| Cloud Native Application Lifecycle (CNSWP v2) | E-SBOM Supply Chain Control (SSCBPv2) | NIST SSDF v1.1 Practices / Tasks |
|---|---|---|
| **1. Develop** — *Security Checks in Development* | Local and PR-level static AST cloud entitlement scanning (`cce`, `pr-review.yml`); commit-bound `cce-access-request/v1` generation on new cloud APIs. | **PO.3.1**, **PO.3.2**, **PW.1.1**, **PW.4.1**, **PW.7.1**, **PW.7.2** |
| **1. Develop** — *Materials & Custom Lenses* | Content-addressed custom lens pinning (`--mapper-sha256`) and deterministic Gate 0 fixture regression verification (`cce lens verify`). | **PO.3.3**, **PO.5.1**, **PW.4.4**, **PW.6.1** |
| **2. Distribute** — *Build Pipeline & Artifacts* | Immutable `esbom.json` generation in CI; strict fail-closed role synthesis (no `--allow-inferred`); signed in-toto E-SBOM attestation attached to container images. | **PS.1.1**, **PS.2.1**, **PS.3.1**, **PS.3.2**, **PW.6.2** |
| **3. Deploy** — *Pre-Flight Deployment Checks* | Policy-as-code (OPA) evaluation comparing attested Static E-SBOM ($$\text{Plane A}$$) against Granted IaC/IAM/RBAC Policy ($$\text{Plane B}$$). | **PW.1.2**, **PW.9.1**, **PW.9.2**, **PS.2.1** |
| **4. Runtime** — *Access & Observability* | Continuous three-plane reconciliation comparing Runtime Cloud Audit Telemetry ($$\text{Plane C}$$) against Static E-SBOM ($$\text{Plane A}$$) and Granted Policy ($$\text{Plane B}$$). | **RV.1.1**, **RV.1.2**, **RV.3.3** |

---

## 5. Live Reference Repository & Drop-In Implementation (`stackgenhq/cce-action@v1`)

You can inspect all five capabilities running live in GitHub Actions:
- **[Code Context Engine E-SBOM Portal (`code-context-engine.github.io`)](https://code-context-engine.github.io/)**: Interactive E-SBOM artifact explorer, CNCF Three-Plane Triad matrix, and NIST SSDF v1.1 mapping.
- **[Reference Demo Repository (`Code-Context-Engine/esbom-reference-demo`)](https://github.com/Code-Context-Engine/esbom-reference-demo)**: Complete runnable repository exercising `scan.json`, `esbom.json`, strict `aws-iam.json`, SHA-256-pinned `.cce/platform-lens.yaml`, Gate 0 lens regression verification (`cce lens verify`), `cce-access-request/v1`, and automated Three-Plane reconciliation (`scripts/reconcile-three-planes.py`).
- **[Live PR #1 Cloud API Diff (`Code-Context-Engine/esbom-reference-demo#1`)](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)**: Open pull request demonstrating an AI coding agent adding `secretsmanager.get_secret_value()` and `sts.assume_role()` with **zero lines changed in `requirements.txt`** (0 SPDX/CycloneDX diff), caught automatically in 18 seconds by the sticky Cloud API diff comment (`+4 / -0`) and SARIF upload.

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

- **[Code Context Engine E-SBOM Portal (`code-context-engine.github.io`)](https://code-context-engine.github.io/)** — Interactive E-SBOM explorer and CNCF TAG Security reference hub
- **[Live E-SBOM Reference Demo (`Code-Context-Engine/esbom-reference-demo`)](https://github.com/Code-Context-Engine/esbom-reference-demo)** and **[Live PR #1 Cloud API Diff](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)**
- **[StackGen CCE Scan on GitHub Marketplace (`stackgenhq/cce-action@v1`)](https://github.com/marketplace/actions/stackgen-cce-scan)** — Composite actions and reusable workflows for E-SBOMs, PR diffs, access requests, quickstart bundles, and Lens Gate 0
- **[CCE Action Developer Guide](https://stackgenhq.github.io/cce-action/)** and **[CCE CLI Documentation](https://appcd-dev.github.io/cce/)**
- **[The Agent Wrote the Code. Least Privilege Is Still Your Job](/blog/coding-agent-least-privilege-cce/)** — Why AI coding agents accelerate privilege drift and why dumping whole repositories into an LLM is not an authorization strategy
- **[You Vibe-Coded the AWS Calls — Do You Know What IAM Permissions You Actually Need?](/blog/cce-cloud-entitlements/)** — CLI walkthrough of `cce` on `kubernetes-sigs/external-dns`
- **[Authorize AI Agent Tool Calls with Open Policy Agent (OPA)](/blog/authorize-ai-agent-tool-calls-opa/)** — Governing the runtime agent tool-execution plane alongside application cloud entitlements

---

## References and Citations

[^1]: CNCF Technical Advisory Group for Security (TAG Security), *Cloud Native Security Whitepaper v2*, May 2022. [https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md](https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md)
[^2]: CNCF TAG Security Supply Chain Security Working Group, *Software Supply Chain Best Practices v2 (SSCBPv2)* and *Authoring Guidelines and Standards*. [https://github.com/cncf/tag-security/blob/main/community/working-groups/supply-chain-security/supply-chain-security-paper-v2/SSCBPv2.md](https://github.com/cncf/tag-security/blob/main/community/working-groups/supply-chain-security/supply-chain-security-paper-v2/SSCBPv2.md)
[^3]: OpenSSF / Linux Foundation, *Supply-chain Levels for Software Artifacts (SLSA) Specification v1.0*. [https://slsa.dev/spec/v1.0/](https://slsa.dev/spec/v1.0/)
[^4]: OWASP GenAI Security Project, *OWASP Top 10 for Agentic Applications (LLM06: Excessive Agency)*. [https://genai.owasp.org/llmrisk/llm062025-excessive-agency/](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/)
[^5]: Jerome H. Saltzer and Michael D. Schroeder, *The Protection of Information in Computer Systems*, Proceedings of the IEEE, Vol. 63, No. 9, 1975. [https://web.mit.edu/Saltzer/www/publications/protection/Basic.html](https://web.mit.edu/Saltzer/www/publications/protection/Basic.html)
[^6]: CNCF in-toto Project, *in-toto Attestation Framework Specification*. [https://github.com/in-toto/attestation](https://github.com/in-toto/attestation)
[^7]: National Institute of Standards and Technology (NIST), *Secure Software Development Framework (SSDF) Version 1.1: Recommendations for Mitigating the Risk of Software Vulnerabilities (NIST SP 800-218)*, February 2022. [https://csrc.nist.gov/publications/detail/sp/800-218/final](https://csrc.nist.gov/publications/detail/sp/800-218/final)

