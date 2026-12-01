---
layout: post
title: "Why We Proposed Static Code-to-Cloud Entitlement SBOMs to CNCF TAG Security (And Where Static Analysis Stops)"
date: 2026-11-30 21:00:00 -0800
description: "An honest look at why SPDX and CycloneDX package SBOMs show zero diff when an AI coding agent adds sts:AssumeRole or secretsmanager:GetSecretValue, why CloudTrail-only CIEM tools delete cold failover code paths, where static AST analysis stops, and why we submitted a Three-Plane Entitlement SBOM (E-SBOM) proposal to CNCF TAG Security."
image: /assets/images/diagrams/go-agents/static-code-to-cloud-esbom-architecture.svg
tags: [security, cncf, sbom, iam, ai-agents, github-actions, cce, supply-chain, devsecops, platform-engineering]
permalink: /blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/
faqs:
  - question: "Is an Entitlement SBOM (E-SBOM) just another compliance acronym, or does it solve a real engineering gap?"
    answer: "If you pitch E-SBOM as another static JSON file to archive in an S3 compliance bucket alongside SPDX and CycloneDX, it is pure acronym fatigue. Where it solves a real engineering problem is at two junctions: (1) catching new cloud SDK calls (like secretsmanager.get_secret_value or sts.assume_role) on a pull request before deploy fails with AccessDenied, and (2) preventing 30-day CloudTrail-only IAM pruning tools from deleting disaster-recovery and failover code paths that haven't executed recently."
  - question: "Why do package SBOMs (SPDX / CycloneDX) miss privilege escalation introduced by AI coding agents?"
    answer: "Most cloud microservices already import a multi-service cloud SDK (for example boto3 in Python or aws-sdk-go-v2 in Go). When an AI coding agent or developer adds a new call like secretsmanager.get_secret_value() or sts.assume_role() using an already-installed SDK, go.mod, requirements.txt, and package.json do not change. A package SBOM diff reports zero changes while the workload's required cloud privilege boundary expands."
  - question: "What can static AST analysis NOT do for IAM least privilege?"
    answer: "Static AST analysis cannot produce a finished, deploy-ready IAM policy on its own for two reasons: (1) runtime resource ARNs (bucket names, KMS keys, queue URLs) almost always come from environment variables or Terraform outputs rather than hardcoded string literals, and (2) a single SDK call in source code (e.g., writing to an encrypted S3 bucket) can trigger implicit downstream IAM checks on the wire (like kms:GenerateDataKey) that do not appear as method calls in the AST."
  - question: "Why should GCP IAM and Azure RBAC policy derivation fail closed on sdk_inferred permissions while the E-SBOM still records them?"
    answer: "Inventory and authorization have opposite failure modes. An evidence report must be comprehensive so human reviewers see every call site, including heuristic or custom-lens matches. By contrast, an automated IAM/RBAC role export (gcp-iam.yaml or azure-rbac.json) must never guess permissions into production: a partial role breaks deployment, and an inferred permission can grant unverified access."
  - question: "Where can I read the standalone CNCF TAG Security whitepaper draft?"
    answer: "The formal, submission-ready whitepaper draft—structured to the CNCF Cloud Native Security Whitepaper v2 lifecycle, Software Supply Chain Best Practices v2 (SSCBPv2) stages, and NIST SSDF v1.1 (SP 800-218)—is published separately at /blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/ and in the Code-Context-Engine/esbom-reference-demo repository."
---

Let's start with an honest question: **does the security industry really need another "SBOM" acronym?**

Security and platform teams are already swimming in Software Package Data Exchange (SPDX), CycloneDX, Vulnerability Exploitability eXchange (VEX), Supply-chain Levels for Software Artifacts (SLSA), and Static Analysis Results Interchange Format (SARIF) artifacts that get generated in continuous integration (CI), uploaded to an object bucket, and never read again. If we pitch **Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)** as *"yet another compliance JSON document to archive,"* engineers will rightfully roll their eyes.

So when we sat down to write a proposal for the **Cloud Native Computing Foundation (CNCF) Technical Advisory Group for Security and Compliance**—which, after the CNCF TOC TAG reboot that archived [`github.com/cncf/tag-security`](https://github.com/cncf/tag-security), now operates inside **[`github.com/cncf/toc` (`tags/tag-security-and-compliance/`)](https://github.com/cncf/toc/tree/main/tags/tag-security-and-compliance)** through time-bound **`kind/initiative`** proposals—we kept the **formal initiative & whitepaper specification** separate from this **engineering post**:

> - **Read the Standalone `cncf/toc` Initiative & Whitepaper Draft:** **[CNCF TAG Security and Compliance Initiative & Whitepaper Proposal: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/)** ([raw submission Markdown in `Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo/blob/main/WHITEPAPER-CNCF-TAG-SECURITY-ESBOM.md))
> - **Interactive Portal & Live Artifacts:** [`https://code-context-engine.github.io/`](https://code-context-engine.github.io/)
> - **Live Demo Repository & Pull Request #1 Diff (`+4 / −0` with `0` Package SBOM diff):** [`Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo) · **[Pull Request #1](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)**
> - **GitHub Marketplace Action (`stackgenhq/cce-action@v1`):** [`https://github.com/marketplace/actions/stackgen-cce-scan`](https://github.com/marketplace/actions/stackgen-cce-scan)

This post is the candid engineering story *behind* that whitepaper: what real problems [`cce`](https://appcd-dev.github.io/cce/) and [`stackgenhq/cce-action@v1`](https://github.com/marketplace/actions/stackgen-cce-scan) actually solve, where static analysis hits a wall (and should never be oversold), and why the CNCF supply-chain model needs a link between source code, granted Identity and Access Management (IAM) roles, and runtime CloudTrail logs.

**Key takeaways**

- **For day-to-day engineers, think "`git diff` for Cloud API calls"—not "compliance SBOM."** Because services already have `boto3` or `aws-sdk-go-v2` installed, adding `secretsmanager.get_secret_value()` or `sts.assume_role()` changes `0` lines in `requirements.txt` / `go.mod` and passes mocked unit tests—only to fail with `AccessDenied` in staging.
- **Static AST inventory protects cold failover paths from blind CloudTrail pruning.** Runtime-only Cloud Infrastructure Entitlement Management (CIEM) tools recommend deleting permissions that haven't executed in 30–90 days, breaking disaster-recovery failover functions during the next real outage.
- **Be honest about where static analysis stops.** A tree-sitter syntax parse cannot see runtime resource Amazon Resource Names (ARNs) injected from environment variables, nor implicit downstream wire checks (like Key Management Service / KMS calls behind an encrypted Amazon Simple Storage Service / S3 bucket). It gives you deterministic `file:line` *operation receipts*; your team still scopes the *resources*.
- **Separate evidence inventory from strict role generation.** Emit `scan.json` and `esbom.json` unconditionally for review, but **fail closed** (no `--allow-inferred`) when exporting Google Cloud Platform (GCP) IAM (`gcp-iam.yaml`) or Microsoft Azure role-based access control (`azure-rbac.json`) roles if any operation lacks an exact catalog match.
- **The formal CNCF TAG Security whitepaper is published as a standalone specification.** Read or critique the full CNSWP v2 / SSCBPv2 / NIST SSDF v1.1 draft at **[`/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/`](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/)**.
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

## 4. Adapting to the New `cncf/toc` Process (After `cncf/tag-security` Was Archived)

If you try to open a pull request against [`github.com/cncf/tag-security`](https://github.com/cncf/tag-security) today, you will find the repository archived. Under the CNCF Technical Oversight Committee (TOC) TAG restructuring:

1. **Where Security & Compliance lives now:** Standing TAG repositories were consolidated into **[`github.com/cncf/toc/tree/main/tags/tag-security-and-compliance`](https://github.com/cncf/toc/tree/main/tags/tag-security-and-compliance)** (**TAG Security and Compliance**)[^2].
2. **How new work is proposed (`initiative.yml`):** Instead of open-ended working groups or 50-page monolithic PDFs (see [`cncf/toc#1718`](https://github.com/cncf/toc/issues/1718), which the TOC split into focused 10–12 page papers), work is proposed as a time-bound **Initiative** via [`cncf/toc/.github/ISSUE_TEMPLATE/initiative.yml`](https://github.com/cncf/toc/blob/main/.github/ISSUE_TEMPLATE/initiative.yml) (`[Initiative]: ...`, labeled `kind/initiative` and `tag/security-and-compliance`) with explicit **Planned Milestones** and **Exit Criteria**, tracked on the [CNCF Initiative Progress Tracking Board (`orgs/cncf/projects/65`)](https://github.com/orgs/cncf/projects/65/views/2).
3. **Four active `cncf/toc` initiatives our proposal plugs directly into:**
   - **[`cncf/toc#1942` — *Cloud Native AI Security Whitepaper - AI Agents*](https://github.com/cncf/toc/issues/1942):** Focused 10–12 page TOC AI subproject whitepaper covering AI agent security risks in cloud-native environments.
   - **[`cncf/toc#1910` — *Cloud Native Security Controls Catalog Refresh*](https://github.com/cncf/toc/issues/1910) (`tags/tag-security-and-compliance/initiatives/cloud-native-security-controls-catalog`):** Expressing CNCF security controls in machine-readable **[OpenSSF Gemara (`gemara.openssf.org`)](https://gemara.openssf.org/)** YAML (Capabilities → Threats → Control Objectives → Assessment Requirements).
   - **[`cncf/toc#1709` — *CNCF Software Supply Chain Insights*](https://github.com/cncf/toc/issues/1709) (`tags/tag-security-and-compliance/initiatives/supply-chain-insights`):** Whose April 2026 report explicitly found that project-published package SBOMs were inconsistent and that **rebuilding supply-chain metadata directly from project source trees** was far more reliable.
   - **[`cncf/toc#1797` — *Specification for Declaring Application Integration Dependencies*](https://github.com/cncf/toc/issues/1797) (`tags/tag-developer-experience/initiatives/spec-for-declaring-app-integration`):** Defining programmatic external API and service dependency declarations from application source code.

Rather than bloating this blog post with committee templates and Gemara YAML schemas, we published the complete, submission-ready `cncf/toc` Initiative Request Form, 10-page whitepaper draft, and OpenSSF Gemara control catalog as a standalone document:

> **[Read the Standalone `cncf/toc` Initiative & Whitepaper Draft: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/)**
> *(Also available as raw submission Markdown in [`Code-Context-Engine/esbom-reference-demo/WHITEPAPER-CNCF-TAG-SECURITY-ESBOM.md`](https://github.com/Code-Context-Engine/esbom-reference-demo/blob/main/WHITEPAPER-CNCF-TAG-SECURITY-ESBOM.md) and [`code-context-engine.github.io/whitepaper.md`](https://code-context-engine.github.io/whitepaper.md).)*

Here is the core architectural idea at the heart of the whitepaper—and why it solves a real production problem that neither static tools nor runtime CloudTrail tools can solve alone.

### The Three-Plane Cloud Entitlement Verification Triad (Why CloudTrail-Only CIEM Breaks Failover)

In the whitepaper, we define three distinct planes of cloud entitlement truth (**Figure 1**, Panel 4):

$$\begin{aligned}
\text{Plane A (Static E-SBOM)} &= \text{Cloud API operations statically referenced in source AST at commit } c \\
\text{Plane B (Granted Policy)} &= \text{Cloud IAM / RBAC permissions granted to the workload identity in IaC} \\
\text{Plane C (Runtime Audit)} &= \text{Cloud API operations observed in production audit logs over window } W
\end{aligned}$$

If you only look at one or two of these planes, you get burned:
- **If you only look at Plane B (IaC scanners like `tfsec` or `checkov`):** You know a role grants `s3:GetObject` and `s3:DeleteBucket`, but you have no idea whether the application code actually needs `s3:DeleteBucket` or if it's leftover bloat from three years ago.
- **If you only look at Plane B vs. Plane C (commercial CloudTrail-only CIEM tools):** The CIEM tool watches 30 to 90 days of CloudTrail logs and says, *"Hey, `payments-api` hasn't called `s3:ListAllMyBuckets` in 60 days—delete it from the IAM role!"*
  So you delete it. Two months later, a primary bucket outage triggers `verify_failover_buckets()` in your disaster-recovery code path—and **failover crashes with `AccessDenied` because your 30-day runtime window didn't include a disaster!**

When you intersect all three planes (**Plane A: Static AST**, **Plane B: Granted IAM**, **Plane C: Runtime CloudTrail**), you get three unambiguous answers:

| Set Difference | Condition | What It Actually Means in Production |
|---|---|---|
| **1. Truly Dead Privilege** | $$\text{Plane B} \setminus \text{Plane A} \neq \emptyset$$ | Granted in Terraform/IAM, and **zero lines of source code in the deployed commit can call it**. Safe to prune. |
| **2. Cold / Failover Code Paths** | $$\text{Plane A} \setminus \text{Plane C} \neq \emptyset$$ | Present in source AST (`verify_failover_buckets()`), but didn't fire in the last 30 days of CloudTrail. **Do NOT blindly prune via CloudTrail-only CIEM**—either keep the permission for failover or delete the dead function first. |
| **3. Unmapped Wrapper or Runtime Compromise** | $$\text{Plane C} \setminus \text{Plane A} \neq \emptyset$$ | Fired in production CloudTrail, but **absent from the Static E-SBOM**. Either you have an unmapped dynamic wrapper (add a lens) or someone is abusing the container's credentials at runtime. |

### Where Skepticism Is 100% Justified (What the Whitepaper Explicitly Marks Out of Scope)

To keep the whitepaper honest—and prevent E-SBOMs from being oversold as magic—the `Out of Scope / Non-Goals` section of our [whitepaper draft](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/) explicitly calls out three things static AST analysis **cannot** do:

1. **Static ASTs cannot resolve runtime resource ARNs from environment variables:** Bucket names, KMS key ARNs, and queue URLs almost always come from environment variables or Terraform outputs at deploy time. Static code analysis gives you the candidate *operations* (`s3:GetObject`, `secretsmanager:GetSecretValue`); your infrastructure code still scopes the target *resources*.
2. **Static ASTs cannot see implicit downstream cloud calls on the wire:** When your code writes to an KMS-encrypted S3 bucket or DynamoDB table, AWS evaluates `kms:GenerateDataKey` and `kms:Decrypt` behind the scenes even though your code only called `s3.put_object()`. Static call-site analysis complements runtime testing (`iamlive`, staging integration tests, CloudTrail); it does not replace it.
3. **Internal SDK wrappers require a custom lens:** If microservices call an internal wrapper package instead of raw `boto3`, a static scanner looking only at the app repo needs a SHA-256-pinned YAML lens (`.cce/platform-lens.yaml`) to map the wrapper's methods.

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

- **[Standalone Whitepaper Draft: CNCF TAG Security Proposal — Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/)** — Full formal specification mapped to CNSWP v2, SSCBPv2, and NIST SSDF v1.1
- **[Code Context Engine E-SBOM Portal (`code-context-engine.github.io`)](https://code-context-engine.github.io/)** — Interactive E-SBOM explorer and CNCF TAG Security reference hub
- **[Live E-SBOM Reference Demo (`Code-Context-Engine/esbom-reference-demo`)](https://github.com/Code-Context-Engine/esbom-reference-demo)** and **[Live PR #1 Cloud API Diff](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)**
- **[StackGen CCE Scan on GitHub Marketplace (`stackgenhq/cce-action@v1`)](https://github.com/marketplace/actions/stackgen-cce-scan)** — Composite actions and reusable workflows for E-SBOMs, PR diffs, access requests, quickstart bundles, and Lens Gate 0
- **[CCE Action Developer Guide](https://stackgenhq.github.io/cce-action/)** and **[CCE CLI Documentation](https://appcd-dev.github.io/cce/)**
- **[The Agent Wrote the Code. Least Privilege Is Still Your Job](/blog/coding-agent-least-privilege-cce/)** — Why AI coding agents accelerate privilege drift and why dumping whole repositories into an LLM is not an authorization strategy
- **[You Vibe-Coded the AWS Calls — Do You Know What IAM Permissions You Actually Need?](/blog/cce-cloud-entitlements/)** — CLI walkthrough of `cce` on `kubernetes-sigs/external-dns`
- **[Authorize AI Agent Tool Calls with Open Policy Agent (OPA)](/blog/authorize-ai-agent-tool-calls-opa/)** — Governing the runtime agent tool-execution plane alongside application cloud entitlements

---

## References and Citations

[^1]: CNCF Technical Advisory Group for Security, *Cloud Native Security Whitepaper v2*, May 2022 (archived repository; succeeded by `cncf/toc/tags/tag-security-and-compliance`). [https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md](https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md)
[^2]: CNCF TAG Security and Compliance, *Charter, Subprojects, and Initiatives in `cncf/toc`* ([`tags/tag-security-and-compliance`](https://github.com/cncf/toc/tree/main/tags/tag-security-and-compliance)), *Cloud Native Security Controls Refresh* ([`cncf/toc#1910`](https://github.com/cncf/toc/issues/1910)), *CNCF Software Supply Chain Insights* ([`cncf/toc#1709`](https://github.com/cncf/toc/issues/1709)), and *Cloud Native AI Security Whitepaper - AI Agents* ([`cncf/toc#1942`](https://github.com/cncf/toc/issues/1942)).
[^3]: OpenSSF / Linux Foundation, *Supply-chain Levels for Software Artifacts (SLSA) Specification v1.0*. [https://slsa.dev/spec/v1.0/](https://slsa.dev/spec/v1.0/)
[^4]: OWASP GenAI Security Project, *OWASP Top 10 for Agentic Applications (LLM06: Excessive Agency)*. [https://genai.owasp.org/llmrisk/llm062025-excessive-agency/](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/)
[^5]: Jerome H. Saltzer and Michael D. Schroeder, *The Protection of Information in Computer Systems*, Proceedings of the IEEE, Vol. 63, No. 9, 1975. [https://web.mit.edu/Saltzer/www/publications/protection/Basic.html](https://web.mit.edu/Saltzer/www/publications/protection/Basic.html)
[^6]: CNCF in-toto Project, *in-toto Attestation Framework Specification*. [https://github.com/in-toto/attestation](https://github.com/in-toto/attestation)
[^7]: National Institute of Standards and Technology (NIST), *Secure Software Development Framework (SSDF) Version 1.1: Recommendations for Mitigating the Risk of Software Vulnerabilities (NIST SP 800-218)*, February 2022. [https://csrc.nist.gov/publications/detail/sp/800-218/final](https://csrc.nist.gov/publications/detail/sp/800-218/final)

