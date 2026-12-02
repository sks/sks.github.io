---
layout: post
title: "Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Closing the Cloud Privilege Gap That Package SBOMs Miss"
date: 2026-11-30 21:00:00 -0800
math: true
mermaid: true
description: "Why SPDX and CycloneDX package SBOMs show zero diff when a pull request adds sts:AssumeRole or secretsmanager:GetSecretValue, why CloudTrail-only CIEM tools delete cold failover code paths, where static AST analysis stops, and how a Three-Plane Entitlement SBOM (E-SBOM) baseline closes the gap."
image: /assets/images/diagrams/go-agents/static-code-to-cloud-esbom-architecture.svg
tags: [security, cncf, sbom, iam, github-actions, cce, supply-chain, devsecops, platform-engineering]
permalink: /blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/
faqs:
  - question: "Is an Entitlement SBOM (E-SBOM) just another compliance acronym, or does it solve a real engineering gap?"
    answer: "If you pitch E-SBOM as another static JSON file to archive in an S3 compliance bucket alongside SPDX and CycloneDX, it is pure acronym fatigue. Where it solves a real engineering problem is at two junctions: (1) catching new cloud SDK calls (like secretsmanager.get_secret_value or sts.assume_role) on a pull request before deploy fails with AccessDenied, and (2) preventing 30-day CloudTrail-only IAM pruning tools from deleting disaster-recovery and failover code paths that haven't executed recently."
  - question: "Why do package SBOMs (SPDX / CycloneDX) miss cloud privilege expansion on pull requests?"
    answer: "Most cloud microservices already import a multi-service cloud SDK (for example boto3 in Python or aws-sdk-go-v2 in Go). When a pull request adds a new call like secretsmanager.get_secret_value() or sts.assume_role() using an already-installed SDK, go.mod, requirements.txt, and package.json do not change. A package SBOM diff reports zero changes while the workload's required cloud privilege boundary expands."
  - question: "What can static AST analysis NOT do for IAM least privilege?"
    answer: "Static AST analysis cannot produce a finished, deploy-ready IAM policy on its own for two reasons: (1) runtime resource ARNs (bucket names, KMS keys, queue URLs) almost always come from environment variables or Terraform outputs rather than hardcoded string literals, and (2) a single SDK call in source code (e.g., writing to an encrypted S3 bucket) can trigger implicit downstream IAM checks on the wire (like kms:GenerateDataKey) that do not appear as method calls in the AST."
  - question: "Why should GCP IAM and Azure RBAC policy derivation fail closed on sdk_inferred permissions while the E-SBOM still records them?"
    answer: "Inventory and authorization have opposite failure modes. An evidence report must be comprehensive so human reviewers see every call site, including heuristic or custom-lens matches. By contrast, an automated IAM/RBAC role export (gcp-iam.yaml or azure-rbac.json) must never guess permissions into production: a partial role breaks deployment, and an inferred permission can grant unverified access."
  - question: "Where can I read the standalone Static Code-to-Cloud E-SBOM whitepaper specification?"
    answer: "The formal whitepaper specification—including the normative JSON schemas, Three-Plane Verification Triad, OpenSSF Gemara control catalog, and NIST SSDF v1.1 (SP 800-218) lifecycle mapping—is published separately at /blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/ and in the Code-Context-Engine/esbom-reference-demo repository."
---

Let's start with an honest question: **does the security industry really need another "SBOM" acronym?**

Security and platform teams are already swimming in Software Package Data Exchange (SPDX), CycloneDX, Vulnerability Exploitability eXchange (VEX), Supply-chain Levels for Software Artifacts (SLSA), and Static Analysis Results Interchange Format (SARIF) artifacts that get generated in continuous integration (CI), uploaded to an object bucket, and never read again. If we pitch **Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)** as *"yet another compliance JSON document to archive,"* engineers will rightfully roll their eyes.

The real problem isn't a shortage of compliance artifacts—it is a blind spot between **what application code intends to call** and **what cloud infrastructure grants**:

1. **At pull-request time, cloud capability drift is invisible to package SBOMs.** Because a microservice already imports `boto3` or `aws-sdk-go-v2`, a feature branch can wire in `secretsmanager.get_secret_value()`, `kms.decrypt()`, or `sts.assume_role()` without changing a single line in `requirements.txt` or `go.mod`. Your SPDX/CycloneDX diff is `0`, mocked unit tests pass, and the surprise arrives in staging as an `AccessDenied` crash—often "fixed" under deadline pressure by widening the Terraform IAM role to `s3:*` or `secretsmanager:*`.
2. **At runtime, CloudTrail-only pruning deletes cold disaster-recovery code paths.** Commercial Cloud Infrastructure Entitlement Management (CIEM) tools watch 30 to 90 days of runtime audit logs and flag any unused permission for deletion. If a permission only fires inside `verify_failover_buckets()` during a regional outage, a 60-day runtime window sees zero calls and strips the permission—guaranteeing that failover crashes when the real outage hits.

An **Entitlement SBOM (E-SBOM)** fixes both ends of that loop by extracting a deterministic, commit-bound inventory of `(provider, resource, operation)` cloud API call sites directly from the source-code abstract syntax tree (AST)—turning every pull request into a reviewable **Cloud API diff** and giving runtime IAM pruning a source-code ground truth:

> - **Interactive Beginner Primer (Collapsible Step-by-Step Guide):** **[From First Cloud Call to Least Privilege: An Interactive Step-by-Step Primer on CCE & E-SBOMs](/blog/cce-primer-cloud-permissions-from-code-step-by-step/)**
> - **Standalone Whitepaper Specification:** **[Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Whitepaper Specification](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/)** ([raw Markdown in `Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo/blob/main/WHITEPAPER-CNCF-TAG-SECURITY-ESBOM.md))
> - **Interactive Portal & Live Artifacts:** [`https://code-context-engine.github.io/`](https://code-context-engine.github.io/)
> - **Live Demo Repository & Pull Request #1 Diff (`+4 / −0` with `0` Package SBOM diff):** [`Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo) · **[Pull Request #1](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)**
> - **GitHub Marketplace Action (`stackgenhq/cce-action@v1`):** [`https://github.com/marketplace/actions/stackgen-cce-scan`](https://github.com/marketplace/actions/stackgen-cce-scan)

This post breaks down the engineering trade-offs behind [`cce`](https://appcd-dev.github.io/cce/) and [`stackgenhq/cce-action@v1`](https://github.com/marketplace/actions/stackgen-cce-scan): how deterministic AST extraction works, which decisions belong to application code, deterministic CI verification, and human platform reviewers, where static analysis hits a hard wall (and should never be oversold), and how to reconcile source code, granted Identity and Access Management (IAM) roles, and runtime CloudTrail logs.

**Key takeaways**

- **For day-to-day engineers, think "`git diff` for Cloud API calls"—not "compliance SBOM."** Because services already have `boto3` or `aws-sdk-go-v2` installed, adding `secretsmanager.get_secret_value()` or `sts.assume_role()` changes `0` lines in `requirements.txt` / `go.mod` and passes mocked unit tests—only to fail with `AccessDenied` in staging.
- **Application developers write the code, deterministic AST tooling verifies the capability diff, and platform/security owners approve the blast radius.** Treat the cloud entitlement baseline as a cross-team contract in Git rather than a late deployment surprise.
- **Static AST inventory protects cold failover paths from blind CloudTrail pruning.** Runtime-only CIEM tools recommend deleting permissions that haven't executed in 30–90 days, breaking disaster-recovery failover functions during the next real outage.
- **Be honest about where static analysis stops.** A tree-sitter syntax parse cannot see runtime resource Amazon Resource Names (ARNs) injected from environment variables, nor implicit downstream wire checks (like Key Management Service / KMS calls behind an encrypted Amazon Simple Storage Service / S3 bucket). It gives you deterministic `file:line` *operation receipts*; your team still scopes the *resources*.
- **Separate evidence inventory from strict role generation.** Emit `scan.json` and `esbom.json` unconditionally for review, but **fail closed** (no `--allow-inferred`) when exporting Google Cloud Platform (GCP) IAM (`gcp-iam.yaml`) or Microsoft Azure role-based access control (`azure-rbac.json`) roles if any operation lacks an exact catalog match.
{: .key-takeaways}

---

![Figure 1: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) in the CNCF Security Structural Model (Develop, Distribute, Deploy, Runtime) and SSCBPv2 Stages](/assets/images/diagrams/go-agents/static-code-to-cloud-esbom-architecture.svg)
*Figure 1: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) mapped across the CNCF Cloud Native Security Whitepaper v2 lifecycle phases (`Develop` → `Distribute` → `Deploy` → `Runtime`) and Software Supply Chain Best Practices v2 (`Source Code`, `Materials`, `Build Pipelines`, `Artifacts`, `Deployments`).*

---

## 1. The Package SBOM Blind Spot in Cloud Native Repositories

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

Because application repositories and infrastructure-as-code (IaC) repositories are often maintained on different cadences—and unit tests mock cloud SDK clients—a pull request introducing new cloud API calls merges with green CI[^4]. When the deployment subsequently fails in staging or production with `AccessDenied`, engineers under delivery pressure frequently widen the workload's role to `s3:*` or `secretsmanager:*` because there is no machine-readable contract linking the commit to the exact operations its source tree references.

---

## 2. Anatomy of a Static Code-to-Cloud E-SBOM

A Static Code-to-Cloud E-SBOM is generated directly from the abstract syntax tree (AST) of the source repository (using [tree-sitter](https://tree-sitter.github.io/tree-sitter/) grammars across Go, Python, Java, and JavaScript) without executing application code, requiring cloud credentials, or sending proprietary source files to a large language model (LLM).

In [`cce`](https://appcd-dev.github.io/cce/) (`>= 0.0.59`, installed in CI via SHA-256-pinned and SLSA build-provenance-attested release archives) and [`stackgenhq/cce-action@v1`](https://github.com/marketplace/actions/stackgen-cce-scan), a single scan produces four complementary machine-readable evidence artifacts:

1. **Primary Call-Site Report (`scan.json`):** Every AST-resolved call site with its file, line, column, method, call signature, import path, and self-contained provenance (`mapping_source`, `commit`, `lens_file_sha256`).
2. **Cloud-Neutral E-SBOM (`esbom.json` & `esbom.intoto.json`):** Derived via `cce policy export scan.json --format esbom -o esbom.json`, normalizing multi-cloud (AWS, GCP, Azure, Kubernetes, OCI) and custom-lens entitlements into a 100% self-contained bill of materials (with per-row `mapping_source`, `commit`, and `lens_file_sha256` so OPA and Kyverno policies never need to join against a second file).
3. **Versioned IAM Access Request (`cce-access-request/v1`):** Derived via `cce access-request`, grouping deduplicated operations by `(provider, resource, operation)` with call-site counts, commit SHA, service identity, and mapper provenance.
4. **OpenSSF Gemara Layer 4 Evaluation Log (`gemara-log.json`):** Derived via `cce policy export scan.json --format gemara-log -o gemara-log.json` (powered by [`github.com/gemaraproj/go-gemara`](https://github.com/gemaraproj/go-gemara)), emitting machine-readable Layer 4 `EvaluationLog` assessments for `CNSC-ESBOM-01.1` through `CNSC-ESBOM-05.1`.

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
# Strict mode: unverified sdk_inferred permissions are never published into
# GCP IAM, Azure RBAC, or Kubernetes RBAC roles, while scan.json, esbom.json,
# and gemara-log.json preserve the full evidence inventory.
cce policy export "$report_path" --format gcp-iam --provider GCP -o "${output_dir}/gcp-iam.yaml"
cce policy export "$report_path" --format azure-rbac --provider AZURE -o "${output_dir}/azure-rbac.json"
cce policy export "$report_path" --format k8s-rbac --provider KUBERNETES -o "${output_dir}/k8s-rbac.yaml"
cce policy export "$report_path" --format esbom -o "${output_dir}/esbom.json"
cce policy export "$report_path" --format gemara-log -o "${output_dir}/gemara-log.json"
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

### Guardrail 6: From "Shopping List" (`esbom.json`) to Automated "Graded Report Card" (`go-gemara` Layer 4 `EvaluationLog`)

A common question from software engineers is: *"Where does [OpenSSF Gemara (`github.com/gemaraproj/go-gemara`)](https://github.com/gemaraproj/go-gemara) fit into this, and why did we build `--format gemara-log` into `cce` (`>= 0.0.59`)?"*

Think of it as the difference between an **Ingredient List** and an **Automated Report Card**:
- **`scan.json` and `esbom.json` are the Ingredient List:** They list every Cloud (`AWS`, `GCP`, `Azure`) and Kubernetes (`client-go`, `controller-runtime`, Python/Java/JS K8s clients) API operation your code references (`file:line`, `mapping_source`, `commit`, `lens_file_sha256`).
- **Gemara Layer 2/3 (`CNSC-ESBOM-01` through `05`) is the Rulebook:** Five standard security controls defined in YAML (1. Extract & diff AST call sites on PRs; 2. Pin custom wrapper lenses by SHA-256; 3. Pass Gate 0 lens regression checks; 4. Fail closed on `sdk_inferred` guesses during role generation; 5. Reconcile Code vs. Granted IAM vs. Runtime logs).
- **Gemara Layer 4 (`gemara-log.json`) is the Graded Report Card:** Instead of forcing a platform engineer or auditor to inspect four different files by hand to verify those five rules, `cce` (`pkg/policyexport/gemara/emitter.go`) embeds the official `github.com/gemaraproj/go-gemara` (`v0.13.0`) evaluation engine. Running `cce policy export scan.json --format gemara-log -o gemara-log.json` (or `cce reconcile ... --format gemara-log`) executes five deterministic grading steps inside the binary and outputs a single `gogemara.EvaluationLog` JSON artifact where each control is graded `Passed`, `NeedsReview`, or `Failed` with the structured evidence payload attached:

```mermaid
sequenceDiagram
  autonumber
  participant CLI as cce policy export / cce reconcile
  participant Gem as pkg/policyexport/gemara.Evaluate()
  participant Cat as Embedded Permission Catalog
  participant Engine as go-gemara (v0.13.0) ControlEvaluation
  participant Out as gemara-log.json (Layer 4 Report Card)

  CLI->>Gem: Evaluate(EvaluateOptions with Report, AllowInferred, TriadVerdict)
  Gem->>Cat: Classify each entitlement row (catalog_mapped vs custom_lens vs sdk_inferred)
  Cat-->>Gem: Return counts + commit SHA + lens_file_sha256

  rect rgb(235, 245, 255)
    Note over Gem,Engine: 5 Automated Gemara Layer 4 Control Evaluations (Catalog CNSC-ESBOM)
    Gem->>Engine: 1. CNSC-ESBOM-01.1 (extract-ast-call-sites)<br/>Passed if FilesScanned > 0 or Entitlements > 0
    Gem->>Engine: 2. CNSC-ESBOM-02.1 (verify-lens-sha256)<br/>Passed if built-in or valid 64-hex SHA-256 pin (Failed if unpinned)
    Gem->>Engine: 3. CNSC-ESBOM-03.1 (verify-gate-0-regression)<br/>Passed when regressed_count == 0
    Gem->>Engine: 4. CNSC-ESBOM-04.1 (verify-strict-role-derivation)<br/>Passed if AllowInferred == false (Failed if --allow-inferred enabled)
    Gem->>Engine: 5. CNSC-ESBOM-05.1 (reconcile-three-planes)<br/>Passed if B minus A == 0 and C minus A == 0 (NeedsReview if drift detected)
  end

  Engine-->>Gem: gogemara.UpdateAggregateResult(overall, ctrl.Result)
  Gem-->>Out: Write gogemara.EvaluationLog (Metadata, Author=cce, Target=commit, Evaluations 1..5)
```

---

## 4. The Decision Loop & The Three-Plane Cloud Entitlement Triad

Deploying a scanner in CI or turning on a runtime CloudTrail dashboard is not, by itself, a security control. A tool provides a mechanism; your engineering organization still has to define the **baseline**—and decide which step of the loop belongs to the application developer, which belongs to deterministic verification code, and which belongs to a platform or security reviewer.

### Who Owns Which Decision? (Application Developer vs. Deterministic Code vs. Platform/Security Reviewer)

Letting application repositories silently alter their own production IAM permissions is a recipe for privilege creep; conversely, throwing every pull request into a three-week manual security approval queue guarantees that teams will work around the process.

The solution is a strict division of labor where **the developer writes the application code, deterministic AST code extracts and verifies the capability diff, and a human platform or security reviewer approves any expansion of the privilege boundary** (**Table 2**):

*Table 2: Decision ownership across the Static Code-to-Cloud E-SBOM loop.*

| Decision in the Delivery Loop | Owner | How It Is Executed and Verified |
|---|---|---|
| **1. Write or refactor application logic** | Application developer | Writes SDK or internal wrapper calls (e.g., `boto3`, `aws-sdk-go-v2`, `PlatformVault.fetch_secret`) to implement the feature. |
| **2. Extract cloud API capability intent** | Deterministic code (`cce` AST + SHA-256 lens) | Parses the source AST with tree-sitter and resolves `(provider, resource, operation)` tuples with exact `file:line` receipts. |
| **3. Detect capability expansion on a PR** | Deterministic code (`pr-review.yml` / `cce diff`) | Diffs the PR head E-SBOM against the base branch E-SBOM (`+added / -removed` operations) and emits SARIF + a commit-pinned `cce-access-request/v1` receipt. |
| **4. Synthesize candidate IAM/RBAC role drafts** | Deterministic code (`cce policy export` strict mode) | Emits candidate `aws-iam.json`, `gcp-iam.yaml`, or `azure-rbac.json` **only** when every operation is `catalog_mapped`; fails closed on `sdk_inferred` guesses. |
| **5. Scope target resource ARNs & approve new capabilities** | Human reviewer (Platform / Security via `CODEOWNERS`) | Reviews the PR diff and `cce-access-request/v1` receipt, binds operations to specific resource ARNs/conditions in Terraform/OpenTofu, and approves the merge. |
| **6. Reconcile dead privilege vs. cold failover paths** | Deterministic code + Human risk owner | Intersects the Static E-SBOM (Plane A), Granted IAM Policy (Plane B), and Runtime Audit Logs (Plane C) before pruning any permission. |

### The Three-Plane Cloud Entitlement Verification Triad (Why CloudTrail-Only CIEM Breaks Failover)

Why does Step 6 require intersecting three planes instead of just diffing Terraform against CloudTrail? Because in production, cloud entitlements exist across three distinct planes of truth (**Figure 1**, Panel 4):

$$\begin{aligned}
\text{Plane A (Static E-SBOM)} &= \text{Cloud API operations statically referenced in source AST at commit } c \\
\text{Plane B (Granted Policy)} &= \text{Cloud IAM / RBAC permissions granted to the workload identity in IaC} \\
\text{Plane C (Runtime Audit)} &= \text{Cloud API operations observed in production audit logs over window } W
\end{aligned}$$

If you only look at one or two of these planes, you get burned:
- **If you only look at Plane B (IaC scanners like `tfsec` or `checkov`):** You know a role grants `s3:GetObject` and `s3:DeleteBucket`, but you have no idea whether the application code actually needs `s3:DeleteBucket` or if it's leftover bloat from three years ago.
- **If you only look at Plane B vs. Plane C (commercial CloudTrail-only CIEM tools):** The CIEM tool watches 30 to 90 days of CloudTrail logs and says, *"Hey, `payments-api` hasn't called `s3:ListAllMyBuckets` in 60 days—delete it from the IAM role!"*
  So you delete it. Two months later, a primary bucket outage triggers `verify_failover_buckets()` in your disaster-recovery code path—and **failover crashes with `AccessDenied` because your 30-day runtime window didn't include a disaster!**

When you intersect all three planes (**Plane A: Static AST**, **Plane B: Granted IAM**, **Plane C: Runtime CloudTrail**), you get three unambiguous answers (**Table 3**):

*Table 3: Set-difference equations across the Three-Plane Cloud Entitlement Verification Triad.*

| Set Difference | Condition | What It Actually Means in Production |
|---|---|---|
| **1. Truly Dead Privilege** | $$\text{Plane B} \setminus \text{Plane A} \neq \emptyset$$ | Granted in Terraform/IAM, and **zero lines of source code in the deployed commit can call it**. Safe to prune. |
| **2. Cold / Failover Code Paths** | $$\text{Plane A} \setminus \text{Plane C} \neq \emptyset$$ | Present in source AST (`verify_failover_buckets()`), but didn't fire in the last 30 days of CloudTrail. **Do NOT blindly prune via CloudTrail-only CIEM**—either keep the permission for failover or delete the dead function first. |
| **3. Unmapped Wrapper or Runtime Compromise** | $$\text{Plane C} \setminus \text{Plane A} \neq \emptyset$$ | Fired in production CloudTrail, but **absent from the Static E-SBOM**. Either you have an unmapped dynamic wrapper (add a lens) or someone is abusing the container's credentials at runtime. |

### Where Skepticism Is 100% Justified (What Static AST Analysis Explicitly Cannot Do)

To prevent E-SBOMs from being oversold as magic, our [standalone whitepaper specification](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/) explicitly marks three boundaries as out of scope for static AST analysis:

1. **Static ASTs cannot resolve runtime resource ARNs from environment variables:** Bucket names, KMS key ARNs, and queue URLs almost always come from environment variables or Terraform outputs at deploy time. Static code analysis gives you the candidate *operations* (`s3:GetObject`, `secretsmanager:GetSecretValue`); your infrastructure code still scopes the target *resources*.
2. **Static ASTs cannot see implicit downstream cloud calls on the wire:** When your code writes to a KMS-encrypted S3 bucket or DynamoDB table, AWS evaluates `kms:GenerateDataKey` and `kms:Decrypt` behind the scenes even though your code only called `s3.put_object()`. Static call-site analysis complements runtime testing (`iamlive`, staging integration tests, CloudTrail); it does not replace it.
3. **Internal SDK wrappers require a custom lens:** If microservices call an internal wrapper package instead of raw `boto3`, a static scanner looking only at the app repo needs a SHA-256-pinned YAML lens (`.cce/platform-lens.yaml`) to map the wrapper's methods.

---

## 5. Live Reference Repository & Drop-In Implementation (`stackgenhq/cce-action@v1`)

You can inspect all five capabilities running live in GitHub Actions:
- **[Code Context Engine E-SBOM Portal (`code-context-engine.github.io`)](https://code-context-engine.github.io/)**: Interactive E-SBOM artifact explorer, CNCF Three-Plane Triad matrix, and NIST SSDF v1.1 mapping.
- **[Reference Demo Repository (`Code-Context-Engine/esbom-reference-demo`)](https://github.com/Code-Context-Engine/esbom-reference-demo)**: Complete runnable repository exercising `scan.json`, self-contained `esbom.json`, strict `aws-iam.json` / `k8s-rbac.yaml`, OpenSSF Gemara Layer 4 evaluation logs (`gemara-log.json` via `github.com/gemaraproj/go-gemara`), SHA-256-pinned `.cce/platform-lens.yaml`, Gate 0 lens regression verification (`cce lens verify`), `cce-access-request/v1`, and native Three-Plane reconciliation (`cce reconcile --esbom esbom.json --granted granted-iam.json --runtime cloudtrail.json -o triad-verdict.json`).
- **[Live PR #1 Cloud API Diff (`Code-Context-Engine/esbom-reference-demo#1`)](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)**: Open pull request demonstrating a feature branch adding `secretsmanager.get_secret_value()` and `sts.assume_role()` with **zero lines changed in `requirements.txt`** (0 SPDX/CycloneDX diff), caught automatically in 18 seconds by the sticky Cloud API diff comment (`+4 / -0`) and SARIF upload.

[`StackGen CCE Scan`](https://github.com/marketplace/actions/stackgen-cce-scan) is published on the GitHub Marketplace (`stackgenhq/cce-action@v1`, release `@v0.6.0` bundling `cce v0.0.59` verified via SHA-256 and SLSA build provenance) and runs on standard Linux and macOS runners with zero cloud account setup and field diagnostics disabled by default.

### Workflow 1: Continuous E-SBOM, Strict Cloud/K8s Policy Export & Gemara Report Card on Push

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

      - name: Generate Cloud & K8s API E-SBOM, strict policy drafts, and Gemara Layer 4 log
        id: cce
        uses: stackgenhq/cce-action@v1
        with:
          language: AUTO
          filter: cloud
          export-policies: true
          scan-timeout: "300"

      - name: Upload E-SBOM, in-toto statement, Gemara log, and policy artifacts
        uses: actions/upload-artifact@v4
        with:
          name: cce-esbom-${{ github.sha }}
          path: |
            ${{ steps.cce.outputs.report-path }}
            ${{ steps.cce.outputs.esbom-path }}
            ${{ steps.cce.outputs.intoto-statement-path }}
            ${{ steps.cce.outputs.gemara-log-path }}
            ${{ steps.cce.outputs.aws-iam-path }}
            ${{ steps.cce.outputs.gcp-iam-path }}
            ${{ steps.cce.outputs.azure-rbac-path }}
            ${{ steps.cce.outputs.k8s-rbac-path }}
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

- **[Standalone Whitepaper Specification: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/)** — Normative schemas, Three-Plane Verification Triad, OpenSSF Gemara controls, and NIST SSDF v1.1 mapping
- **[Code Context Engine E-SBOM Portal (`code-context-engine.github.io`)](https://code-context-engine.github.io/)** — Interactive E-SBOM explorer and Three-Plane Triad reference hub
- **[Live E-SBOM Reference Demo (`Code-Context-Engine/esbom-reference-demo`)](https://github.com/Code-Context-Engine/esbom-reference-demo)** and **[Live PR #1 Cloud API Diff](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)**
- **[StackGen CCE Scan on GitHub Marketplace (`stackgenhq/cce-action@v1`)](https://github.com/marketplace/actions/stackgen-cce-scan)** — Composite actions and reusable workflows for E-SBOMs, PR diffs, access requests, quickstart bundles, and Lens Gate 0
- **[CCE Action Developer Guide](https://stackgenhq.github.io/cce-action/)** and **[CCE CLI Documentation](https://appcd-dev.github.io/cce/)**
- **[You Vibe-Coded the AWS Calls — Do You Know What IAM Permissions You Actually Need?](/blog/cce-cloud-entitlements/)** — CLI walkthrough of `cce` on `kubernetes-sigs/external-dns`

---

## References and Citations

[^1]: CNCF Cloud Native Security Whitepaper v2, *Lifecycle Phases: Develop, Distribute, Deploy, and Runtime*. [https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md](https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md)
[^2]: CNCF Software Supply Chain Best Practices v2 (SSCBPv2) and OpenSSF Gemara ([`gemara.openssf.org`](https://gemara.openssf.org/)).
[^3]: OpenSSF / Linux Foundation, *Supply-chain Levels for Software Artifacts (SLSA) Specification v1.0*. [https://slsa.dev/spec/v1.0/](https://slsa.dev/spec/v1.0/)
[^4]: Jerome H. Saltzer and Michael D. Schroeder, *The Protection of Information in Computer Systems*, Proceedings of the IEEE, Vol. 63, No. 9, 1975. [https://web.mit.edu/Saltzer/www/publications/protection/Basic.html](https://web.mit.edu/Saltzer/www/publications/protection/Basic.html)
[^5]: CNCF in-toto Project, *in-toto Attestation Framework Specification*. [https://github.com/in-toto/attestation](https://github.com/in-toto/attestation)
[^6]: National Institute of Standards and Technology (NIST), *Secure Software Development Framework (SSDF) Version 1.1: Recommendations for Mitigating the Risk of Software Vulnerabilities (NIST SP 800-218)*, February 2022. [https://csrc.nist.gov/publications/detail/sp/800-218/final](https://csrc.nist.gov/publications/detail/sp/800-218/final)

