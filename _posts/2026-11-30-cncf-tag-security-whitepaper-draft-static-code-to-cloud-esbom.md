---
layout: post
title: "CNCF TAG Security and Compliance Initiative & Whitepaper Proposal: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)"
date: 2026-11-30 20:30:00 -0800
description: "Standalone cncf/toc Initiative proposal (.github/ISSUE_TEMPLATE/initiative.yml) and 10-page whitepaper draft for CNCF TAG Security and Compliance (cncf/toc/tags/tag-security-and-compliance), aligned with OpenSSF Gemara (cncf/toc#1910), the Cloud Native AI Security Whitepaper on AI Agents (cncf/toc#1942), and Supply Chain Insights (cncf/toc#1709)."
image: /assets/images/diagrams/go-agents/static-code-to-cloud-esbom-architecture.svg
tags: [cncf, security, sbom, supply-chain, iam, ai-agents, whitepaper, nist-ssdf, gemara]
permalink: /blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/
faqs:
  - question: "Where do CNCF Security whitepaper and initiative proposals live now that github.com/cncf/tag-security is archived?"
    answer: "Following the CNCF Technical Oversight Committee (TOC) TAG restructuring, github.com/cncf/tag-security was archived and reorganized into TAG Security and Compliance inside github.com/cncf/toc under tags/tag-security-and-compliance/. New whitepapers and specifications are proposed as time-bound Initiatives via the cncf/toc initiative.yml issue template (labeled kind/initiative and tag/security-and-compliance) and tracked on the CNCF Initiative Progress Tracking Board (orgs/cncf/projects/65)."
  - question: "Which active cncf/toc initiatives does this Static Code-to-Cloud E-SBOM proposal integrate with?"
    answer: "It directly complements four active cncf/toc initiatives: (1) cncf/toc#1942 (Cloud Native AI Security Whitepaper - AI Agents), (2) cncf/toc#1910 (Cloud Native Security Controls Catalog Refresh using OpenSSF Gemara machine-readable Layer 2/3 YAML controls), (3) cncf/toc#1709 (CNCF Software Supply Chain Insights, which found in April 2026 that rebuilding supply-chain metadata directly from project source trees is far more reliable than relying on inconsistent project-published package SBOMs), and (4) cncf/toc#1797 (Specification for Declaring Application Integration Dependencies under TAG Developer Experience)."
  - question: "How does this whitepaper map E-SBOM controls to OpenSSF Gemara and NIST SSDF v1.1 (SP 800-218)?"
    answer: "Appendix A provides an OpenSSF Gemara-compatible (gemara.openssf.org) Threat, Control Objective, and Automated Assessment Requirement catalog aligned with cncf/toc#1910, and Appendix B (Table 5) maps each control across the four Cloud Native Security Whitepaper v2 lifecycle phases to NIST SP 800-218 tasks."
---

> **Editorial Note (Updated for the `cncf/toc` TAG Reboot):** Because [`github.com/cncf/tag-security`](https://github.com/cncf/tag-security) is now archived, all CNCF security whitepapers and standards work run through **[`TAG Security and Compliance` inside `github.com/cncf/toc` (`tags/tag-security-and-compliance/`)](https://github.com/cncf/toc/tree/main/tags/tag-security-and-compliance)** as time-bound **Initiatives** (`.github/ISSUE_TEMPLATE/initiative.yml`).
>
> This document contains two ready-to-submit deliverables:
> 1. **Part 0:** The exact **`cncf/toc` Initiative Request Form (`[Initiative]: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)`)** ready to file in [`github.com/cncf/toc/issues/new?template=initiative.yml`](https://github.com/cncf/toc/issues/new?template=initiative.yml) (or contribute as a subsection to [`cncf/toc#1942` — *Cloud Native AI Security Whitepaper - AI Agents*](https://github.com/cncf/toc/issues/1942) and [`cncf/toc#1910` — *Cloud Native Security Controls Catalog Refresh*](https://github.com/cncf/toc/issues/1910)).
> 2. **Parts 1–3 & Appendices:** The focused, 10-page whitepaper specification (following the TOC's recommendation in [`cncf/toc#1718`](https://github.com/cncf/toc/issues/1718) / [`#1942`](https://github.com/cncf/toc/issues/1942) to keep whitepaper deliverables to 10–12 actionable pages), including an **[OpenSSF Gemara](https://gemara.openssf.org/)** control catalog mapping.
>
> For the candid engineering backstory and trade-offs, read the companion blog post: **[Why We Proposed Static Code-to-Cloud Entitlement SBOMs to CNCF TAG Security and Compliance (And Where Static Analysis Stops)](/blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/)**.
> - **Raw Submission Markdown:** [`WHITEPAPER-CNCF-TAG-SECURITY-ESBOM.md`](https://github.com/Code-Context-Engine/esbom-reference-demo/blob/main/WHITEPAPER-CNCF-TAG-SECURITY-ESBOM.md)
> - **Reference Implementation Repository:** [`github.com/Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo)

---

## Part 0: `cncf/toc` Initiative Request Form (`.github/ISSUE_TEMPLATE/initiative.yml`)

The fields below match the exact schema of [`cncf/toc/.github/ISSUE_TEMPLATE/initiative.yml`](https://github.com/cncf/toc/blob/main/.github/ISSUE_TEMPLATE/initiative.yml) and the milestone layout of [`tags/tag-security-and-compliance/initiatives/`](https://github.com/cncf/toc/tree/main/tags/tag-security-and-compliance/initiatives).

### Name
`Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) for Cloud Native & AI Agent Workloads`

### Short description
Define a vendor-neutral specification, OpenSSF Gemara control objectives, and reference CI pipeline for extracting source-code Cloud API call sites into verifiable Entitlement SBOMs (E-SBOMs) and reconciling them against granted IAM roles and runtime audit logs.

### Responsible group
- `TAG Security and Compliance`
- `TAG Developer Experience` (coordinating with [`cncf/toc#1797`](https://github.com/cncf/toc/issues/1797) and [`cncf/toc#2162`](https://github.com/cncf/toc/issues/2162))

### Does the initiative belong to a subproject?
`No` (Coordinates directly with the TOC **AI** Subproject whitepaper [`cncf/toc#1942`](https://github.com/cncf/toc/issues/1942), the **Cloud Native Security Controls Refresh** initiative [`cncf/toc#1910`](https://github.com/cncf/toc/issues/1910), and **Software Supply Chain Insights** [`cncf/toc#1709`](https://github.com/cncf/toc/issues/1709)).

### Primary contact
Sabith K S (`@sks`, `sks@stackgen.com`)

### Initiative description
As documented in the April 2026 findings of the **CNCF Software Supply Chain Insights** initiative ([`cncf/toc#1709`](https://github.com/cncf/toc/issues/1709)), project-published package SBOMs (SPDX, CycloneDX) are inconsistent across repositories and operate solely at package-manifest granularity. Furthermore, in AI-assisted and agentic development ([`cncf/toc#1942`](https://github.com/cncf/toc/issues/1942), [`cncf/toc#2162`](https://github.com/cncf/toc/issues/2162)), contributors and coding agents frequently introduce new high-privilege cloud SDK calls (`secretsmanager:GetSecretValue`, `sts:AssumeRole`, `kms:Decrypt`) using pre-existing SDK dependencies (`aws-sdk-go-v2`, `boto3`, `@azure/storage-blob`, `google-cloud-storage`), producing **zero diff** in package SBOMs while expanding the workload's cloud privilege perimeter.

This time-bound initiative delivers:
1. A focused (10-page) whitepaper and JSON schema specification for **Static Code-to-Cloud Entitlement SBOMs (E-SBOMs)** and commit-pinned access receipts (`cce-access-request/v1`).
2. **OpenSSF Gemara-compatible** ([`gemara.openssf.org`](https://gemara.openssf.org/)) Layer 2/3 threats, control objectives, and automated assessment requirements for integration into the **Cloud Native Security Controls Refresh** ([`cncf/toc#1910`](https://github.com/cncf/toc/issues/1910)).
3. A runnable, vendor-neutral reference implementation ([`Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo)) demonstrating pull-request Cloud API diffing, SHA-256-pinned wrapper lenses, Gate 0 fixture regression verification, and Three-Plane reconciliation (**Plane A: Static E-SBOM** vs. **Plane B: Granted IaC Policy** vs. **Plane C: Runtime Cloud Audit Logs**).

### Planned Milestones (for `tags/tag-security-and-compliance/initiatives/static-code-to-cloud-esbom/README.md`)

| **Checkpoint** | **Activity Description** |
|:---|:---|
| **1.1** | Publish the 10-page *Static Code-to-Cloud E-SBOM* specification and Three-Plane Verification Triad for review by `TAG Security and Compliance` and [`cncf/toc#1942`](https://github.com/cncf/toc/issues/1942) (AI Agents Security Whitepaper). |
| **1.2** | Align the call-site E-SBOM schema with [`cncf/toc#1797`](https://github.com/cncf/toc/issues/1797) (*Specification for Declaring Application Integration Dependencies*) and [`cncf/toc#1709`](https://github.com/cncf/toc/issues/1709) (*Software Supply Chain Insights*). |
| **2.1** | Author [OpenSSF Gemara](https://gemara.openssf.org/) Layer 2/3 YAML control objectives and assessment requirements (`CNSC-ESBOM-01` through `CNSC-ESBOM-05`) for [`cncf/toc#1910`](https://github.com/cncf/toc/issues/1910). |
| **2.2** | Validate reference CI workflows and Three-Plane drift reconciliation against public cloud-native repositories ([`Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo)). |

### Deliverable(s) or exit criteria
- Merged initiative folder `tags/tag-security-and-compliance/initiatives/static-code-to-cloud-esbom/` in `github.com/cncf/toc`.
- Reviewed 10-page whitepaper and OpenSSF Gemara YAML control catalog (`CNSC-ESBOM-01`–`05`) cross-linked with [`cncf/toc#1910`](https://github.com/cncf/toc/issues/1910) and [`cncf/toc#1942`](https://github.com/cncf/toc/issues/1942).
- Public reference repository ([`Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo)) demonstrating reproducible CI verification.

---

## Executive Summary

### Purpose

This document defines **Static Code-to-Cloud Entitlement Software Bills of Materials (E-SBOMs)** as a cloud-native software supply chain metadata artifact that inventories the cloud application programming interface (API) operations an application or artificial intelligence (AI) agent workload references in source code, binds those operations to verifiable source-code coordinates and commit digests, and enables continuous least-privilege verification across build, deployment, and runtime environments[^1][^2].

### Problem Analysis

Current cloud-native supply chain controls validate **artifact provenance** (Supply-chain Levels for Software Artifacts / SLSA, in-toto)[^3][^6] and **package composition** (Software Package Data Exchange / SPDX, CycloneDX), yet remain blind to **declared cloud capability intent** (**Table 1**). Because multi-service cloud software development kits (SDKs)—such as `aws-sdk-go-v2`, `boto3`, `@azure/storage-blob`, and `google-cloud-storage`—are typically present in a workload's baseline dependency graph, human developers and AI coding agents can introduce high-privilege cloud API invocations (for example, secret retrieval, cryptographic key decryption, or cross-account role assumption) without modifying package manifests (`go.mod`, `requirements.txt`, `package.json`). Consequently, package SBOM diffs report zero change while the workload's required cloud privilege boundary expands.

*Table 1: Comparison of Cloud-Native Supply Chain Metadata Artifacts and Cloud Capability Drift Detection.*

| Supply Chain Artifact | CNCF / Industry Standard | Granularity | Example Record | Detects New `sts:AssumeRole` Call in Existing SDK? |
|---|---|---|---|---|
| **Package SBOM** | SPDX / CycloneDX | Module / Package | `pkg:pypi/boto3@1.35.0` | **No** (`requirements.txt` unchanged) |
| **Function SBOM / VEX** | f-SBOM / OpenVEX | Library Symbol | `urllib3.PoolManager.urlopen` | **No** (tracks Common Vulnerabilities and Exposures / CVE reachability, not cloud APIs) |
| **Build Provenance** | SLSA / in-toto | Build Invocation | `https://slsa.dev/provenance/v1` | **No** (attests builder identity, not SDK calls) |
| **IaC Policy Scan** | OPA / Checkov / tfsec | Terraform / OpenTofu | `aws_iam_role_policy` allows `s3:*` | **No** (scans granted policy, not application source code) |
| **Entitlement SBOM (E-SBOM)** | Proposed (`esbom.json` / `cce-access-request/v1`) | Cloud API Call Site | `("AWS", "sts", "assume_role")` at `src/payments_service.py:56` | **Yes** (flags newly added tuple during pre-merge verification) |

---

## Scope

This specification covers:
- Static abstract syntax tree (AST) extraction of cloud SDK and internal wrapper call sites into normalized `(provider, resource, operation)` entitlement tuples (**Figure 1**).
- Content-addressed pinning (`SHA-256`) and deterministic regression verification (**Gate 0**) of declarative mapping rules (**lenses**) used to resolve organization-specific SDK facades.
- Fail-closed role derivation boundaries separating comprehensive evidence inventories (`esbom.json`, `cce-access-request/v1`) from synthesized cloud provider role definitions (`aws-iam`, `gcp-iam`, `azure-rbac`).
- Three-plane reconciliation comparing **Static E-SBOMs (Plane A)** against **Granted Identity and Access Management / Role-Based Access Control Policies (Plane B)** and **Runtime Cloud Audit Telemetry (Plane C)**.

### Out of Scope / Non-Goals

In alignment with *Software Supply Chain Best Practices v2 (SSCBPv2)*[^2], the following topics are outside the scope of a Static Code-to-Cloud E-SBOM specification:
- **Runtime syscall tracing and dynamic binary instrumentation:** Static E-SBOMs inventory source-level API intent, not runtime kernel or network execution.
- **Runtime resource ARN resolution from external environment variables:** When target resource identifiers (such as Amazon Resource Names / ARNs, bucket names, or queue URLs) are injected at runtime via environment variables or external configuration stores, static AST analysis identifies the required *operations* while infrastructure-as-code (IaC) and human reviewers scope the target *resources*.
- **Implicit downstream cloud service calls:** A single client SDK call (for example, writing an object to an encrypted storage bucket) may trigger downstream service checks on the cloud provider wire (such as Key Management Service / KMS operations) that do not appear as explicit AST nodes in application source code.
- **Effective cloud permission calculation:** Static E-SBOMs do not evaluate cloud provider Service Control Policies (SCPs), permission boundaries, session policies, or cross-account resource policies.
- **Sandboxing of the AI coding agent's own host or Model Context Protocol (MCP) tool calls:** Agent runtime tool authorization is a distinct privilege plane from the cloud permissions required by the application code the agent modifies[^4][^5].

### Assumptions and Shared Responsibility

- Workloads are built from version-controlled source repositories via automated build pipelines capable of emitting immutable build metadata.
- Security teams, platform operators, and application developers share responsibility for least-privilege enforcement: static automation extracts deterministic call-site receipts from source code, while human reviewers and policy-as-code engines scope resource constraints and deployment conditions.

### Projects and Products

Where possible, this document references CNCF open-source projects—including [in-toto](https://in-toto.io/)[^6], [Open Policy Agent (OPA)](https://www.openpolicyagent.org/), and [Argo CD](https://argo-cd.readthedocs.io/)—alongside open-source community tools such as [Sigstore](https://www.sigstore.dev/), [Syft](https://github.com/anchore/syft), [tree-sitter](https://tree-sitter.github.io/tree-sitter/), [Code Context Engine (`cce`)](https://appcd-dev.github.io/cce/), [StackGen CCE Scan (`stackgenhq/cce-action`)](https://github.com/stackgenhq/cce-action), and [OpenTofu](https://opentofu.org/). Per CNCF TAG Security policy[^2], all references to projects or products are provided strictly as real-world implementation examples and do not constitute an endorsement by the CNCF or the authors.

![Figure 1: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) in the CNCF Security Structural Model (Develop, Distribute, Deploy, Runtime) and SSCBPv2 Stages](/assets/images/diagrams/go-agents/static-code-to-cloud-esbom-architecture.svg)
*Figure 1: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) mapped across the CNCF Cloud Native Security Whitepaper v2 lifecycle phases (`Develop` → `Distribute` → `Deploy` → `Runtime`) and Software Supply Chain Best Practices v2 (`Source Code`, `Materials`, `Build Pipelines`, `Artifacts`, `Deployments`).*

---

## Part 1: Audience, Personas, and Assurance Environments

Following the persona structure of *Software Supply Chain Best Practices v2*[^2], **Table 2** defines how each supply chain persona produces, verifies, or consumes E-SBOMs across **Low**, **Moderate**, and **High** risk environments.

*Table 2: CNCF Supply Chain Personas and E-SBOM Responsibilities (Aligned with SSCBPv2 Part 1).*

| Persona (SSCBPv2) | Primary E-SBOM Question | Where to Start (Low / Moderate Risk) | Advanced Practice (High Risk / Regulated) |
|---|---|---|---|
| **Developer & AI Coding Agent Operator** | *Did my commit or agent session add new cloud API dependencies?* | Run local static entitlement checks or inspect the pull-request Cloud API diff before requesting merge. | Attach a commit-pinned `cce-access-request/v1` receipt to every pull request that introduces a new `(provider, resource, operation)` tuple. |
| **Producer's Security Team** | *Are newly introduced cloud operations reviewed, and are internal SDK wrappers mapped accurately?* | Enable Static Analysis Results Interchange Format (SARIF) code-scanning alerts for newly added cloud entitlements on pull requests. | Maintain SHA-256-pinned organization lenses (`--mapper-sha256`) gated by deterministic **Gate 0** fixture regression tests (`cce lens verify`). |
| **Ops & Platform Teams Building Supply Chain Infrastructure** | *Can we automate least-privilege IAM/RBAC role drafts without publishing guessed permissions?* | Archive `esbom.json` in CI alongside SPDX/CycloneDX SBOMs on every default-branch build. | Enforce strict fail-closed role derivation (disallowing `--allow-inferred`) and require OPA pre-flight verification before applying Terraform/OpenTofu IAM changes. |
| **Security Team of Consumer (Verifier)** | *What cloud capabilities does this upstream workload or agent plugin require before deployment?* | Inspect the published `esbom.json` before granting Kubernetes `ServiceAccount` or cloud workload identity bindings. | Verify signed in-toto E-SBOM attestations against organizational admission policy prior to cluster deployment. |
| **Compliance-Focused / CISO** | *Can we demonstrate to auditors that granted cloud roles align with source-code intent and NIST SSDF controls?* | Track repository E-SBOM coverage and pull-request entitlement drift metrics. | Continuously reconcile Static E-SBOMs (Plane A), Granted IAM Policies (Plane B), and Runtime Audit Logs (Plane C) to eliminate unused privilege (**Table 3**). |

---

## Part 2: Concepts — Extending Supply Chain Metadata with E-SBOMs

In SSCBPv2 (*Part 2 > Concepts > Metadata*)[^2], software supply chain security relies on three metadata primitives: **SBOM** (component inventory), **VEX** (vulnerability exploitability status), and **Attestations** (signed in-toto claims about supply chain steps).

### Entitlement SBOM (E-SBOM)

An **Entitlement SBOM (E-SBOM)** extends supply chain metadata from *which libraries are linked* to *which external cloud capabilities are invoked*. A conforming Static Code-to-Cloud E-SBOM MUST record:
1. **Artifact & Source Binding:** Repository identifier, canonical commit digest (`SHA`), and analysis scope (`files_scanned`, language).
2. **Normalized Capability Tuples:** Provider namespace (`AWS`, `GCP`, `AZURE`, `OCI`, or custom organization namespaces), service/resource type, and canonical operation identifier.
3. **Verifiable Call-Site Receipts:** Source file path, line, column, resolved symbol/method, and call expression signature.
4. **Mapper Provenance & Integrity Digest:** Whether each tuple was derived via a verified built-in catalog (`catalog_mapped`), a content-pinned organization lens (`custom_lens` with `lens_sha256`), or heuristic inference (`sdk_inferred`).

#### Normative Call-Site Receipt Schema (`scan.json`)

```json
{
  "files_scanned": 1,
  "summary": {
    "total_entitlements": 4,
    "by_provider": {
      "AWS": 3,
      "TECH_DEBT": 1
    }
  },
  "entitlements": [
    {
      "provider": "AWS",
      "resource": "s3",
      "operation": "list_buckets",
      "file": "src/payments_service.py",
      "line": 20,
      "column": 15,
      "method": "boto3.client('s3').list_buckets",
      "signature": "s3_client.list_buckets()",
      "import_path": "boto3.client('s3')"
    },
    {
      "provider": "TECH_DEBT",
      "resource": "requests",
      "operation": "get",
      "file": "src/payments_service.py",
      "line": 39,
      "column": 11,
      "method": "requests.get",
      "signature": "requests.get(endpoint_url, timeout=5)",
      "import_path": "requests"
    }
  ]
}
```

#### Normative Access-Request Receipt Schema (`cce-access-request/v1`)

```json
{
  "schema": "cce-access-request/v1",
  "service": "payments-api",
  "commit": "4fa06e7",
  "lens_sha256": "ffe3e900c475e3a6f2211052a30da6041e882dd01eb1ed01415e8893220bd984",
  "operations": [
    {
      "provider": "AWS",
      "resource": "s3",
      "operation": "get_object",
      "call_site_count": 1,
      "mapping_source": "catalog_mapped"
    },
    {
      "provider": "AWS",
      "resource": "s3",
      "operation": "list_buckets",
      "call_site_count": 1,
      "mapping_source": "catalog_mapped"
    },
    {
      "provider": "AWS",
      "resource": "s3",
      "operation": "put_object",
      "call_site_count": 1,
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

### The Three-Plane Cloud Entitlement Verification Triad

To connect build-time supply chain metadata with deployment and runtime cloud security (*CNSWP v2: Develop, Distribute, Deploy, Runtime*[^1]), organizations SHOULD evaluate cloud entitlements across three planes (**Figure 1**, Panel 4):

$$\begin{aligned}
\text{Plane A (Static E-SBOM)} &= \text{Cloud API operations statically referenced in source AST at commit } c \\
\text{Plane B (Granted Policy)} &= \text{Cloud IAM / RBAC permissions granted to the workload identity in IaC} \\
\text{Plane C (Runtime Audit)} &= \text{Cloud API operations observed in production audit logs over window } W
\end{aligned}$$

Evaluating set differences across these three planes yields three operational security invariants (**Table 3**):

*Table 3: The Three-Plane Cloud Entitlement Verification Triad and Drift Remediation Equations.*

| Set Difference | Condition | Security Interpretation & Recommended Action |
|---|---|---|
| **Over-Privileged IAM Drift** | $$\text{Plane B} \setminus \text{Plane A} \neq \emptyset$$ | The cloud role or Kubernetes Workload Identity grants permissions that **no source call site in commit $$c$$ references**. Candidate for least-privilege pruning in IaC. |
| **Dormant / Failover Code Paths** | $$\text{Plane A} \setminus \text{Plane C} \neq \emptyset$$ | Source code references cloud operations (for example, disaster-recovery failover, break-glass backup, or rare error handlers) that did not execute during runtime observation window $$W$$. **Cross-checking Plane C against Plane A prevents CloudTrail-only Cloud Infrastructure Entitlement Management (CIEM) tools from deleting cold failover permissions.** |
| **Unmapped Wrapper or Runtime Compromise** | $$\text{Plane C} \setminus \text{Plane A} \neq \emptyset$$ | The running workload invoked a Cloud API operation absent from its Static E-SBOM. Indicates either an unmapped reflection/wrapper call (requiring a custom lens rule) or active credential abuse / post-exploitation lateral movement. |

---

## Part 3: Best Practices Reference (CNSWP v2 Lifecycle & SSCBPv2 Stages)

Following the control taxonomy of *Software Supply Chain Best Practices*[^2], the recommendations below are organized across the five supply chain stages (**Source Code**, **Materials**, **Build Pipelines**, **Artifacts**, and **Deployments and Distribution**), aligned with the four *Cloud Native Security Whitepaper v2* lifecycle phases (**Develop**, **Distribute**, **Deploy**, **Runtime**)[^1] and tagged by assurance tier (**Low Risk**, **Moderate Risk**, **High Risk**).

### Stage 1: Source Code (`CNSWP v2: Develop`)

#### Automation: Scan source code for cloud entitlement drift on every pull request `[Low Risk]` `[Moderate Risk]` `[High Risk]`
Run static AST entitlement extraction on both the base and head revisions of every pull request (`cce diff`). Surface newly added `(provider, resource, operation)` tuples in code review via pull-request annotations and SARIF findings before merge.

#### Verification: Enforce independent review on cloud capability expansion `[Moderate Risk]` `[High Risk]`
When a pull request introduces new cloud write, delete, key-management, secret-access, or identity-assumption operations ($$\text{E-SBOM}_{\text{head}} \setminus \text{E-SBOM}_{\text{base}} \neq \emptyset$$), require explicit approval from a designated security or platform reviewer (`CODEOWNERS` or branch ruleset) supported by a commit-bound `cce-access-request/v1` receipt.

### Stage 2: Materials (`CNSWP v2: Develop / Distribute`)

#### Verification: Pin custom SDK mapping lenses by cryptographic digest `[Moderate Risk]` `[High Risk]`
Treat declarative mapping lenses (`--mapper-file`) that resolve internal platform SDKs or custom facades as security-critical supply chain materials. Compute and record the `SHA-256` digest of repository-local lenses (`lens-file-sha256`), and fail closed if a remote HTTPS lens lacks an explicit `--mapper-sha256` pin or fails digest verification.

#### Automation: Gate organization lens changes with deterministic fixture verification (Gate 0) `[Moderate Risk]` `[High Risk]`
Execute automated regression verification (`cce lens verify`) against a golden fixture corpus on every modification to an organization lens. Fail the pipeline if any previously mapped cloud operation regresses (`regressed-count > 0`), and archive the machine-readable verdict artifact for audit review.

### Stage 3: Build Pipelines (`CNSWP v2: Distribute`)

#### Controlled Environments: Extract E-SBOMs via deterministic AST parsing without external model exfiltration `[Low Risk]` `[Moderate Risk]` `[High Risk]`
Execute E-SBOM generation inside isolated build workers using deterministic syntax parsers (such as tree-sitter) rather than probabilistic large language model (LLM) prompts. Disable external telemetry or unmapped-signature diagnostics by default (`diagnostics: false`) in production build pipelines.

#### Automation: Fail closed on inferred permissions during automated role synthesis `[Moderate Risk]` `[High Risk]`
Never pass heuristic inference flags (`--allow-inferred`) when synthesizing deployable cloud role definitions (such as Google Cloud custom roles or Azure RBAC roles) in CI/CD. If any detected entitlement in the scan report cannot be mapped to a verified catalog permission, abort role emission for that provider and route the E-SBOM to human review.

### Stage 4: Artifacts (`CNSWP v2: Distribute`)

#### Verification: Bind E-SBOMs to build artifacts via signed in-toto attestations `[High Risk]`
Package the cloud-neutral `esbom.json` and `cce-access-request/v1` metadata alongside SPDX/CycloneDX package SBOMs and attach them to the immutable container image digest using signed [in-toto](https://in-toto.io/)[^6] attestations (for example, via Sigstore Cosign or GitHub Artifact Attestations), recording the exact `commit` and `lens_sha256` used during extraction.

### Stage 5: Deployments and Distribution (`CNSWP v2: Deploy & Runtime`)

#### Verification: Enforce pre-flight admission policies comparing E-SBOMs against granted workload identities `[Moderate Risk]` `[High Risk]`
At deployment time (`Deploy` pre-flight check), evaluate the artifact's attested E-SBOM against the target Terraform/OpenTofu IAM role, AWS IAM Roles for Service Accounts (IRSA), Amazon Elastic Kubernetes Service (EKS) Pod Identity, GCP Workload Identity, or Azure Managed Identity using a policy engine (such as OPA). Block or flag deployments where granted permissions exceed declared E-SBOM operations ($$\text{Plane B} \setminus \text{Plane A} \neq \emptyset$$).

#### Automation: Continuously reconcile runtime cloud audit logs against attested E-SBOMs `[High Risk]`
In the `Runtime` phase, correlate production cloud audit telemetry (AWS CloudTrail, GCP Cloud Audit Logs, Azure Activity Logs) with the deployed container's attested E-SBOM. Alert security operations on any runtime API invocation absent from Plane A ($$\text{Plane C} \setminus \text{Plane A} \neq \emptyset$$) as either an unmapped dynamic call path or a potential credential compromise.

*Table 4: CNCF E-SBOM Adoption Maturity Model Across Risk Environments.*

| Assurance Tier (SSCBPv2) | Lifecycle Coverage (CNSWP v2) | Required Supply Chain Controls | Verification Artifacts |
|---|---|---|---|
| **Level 1: Baseline Visibility (`Low Risk`)** | `Develop` → `Distribute` | Deterministic CI scan on default branch; archive call-site JSON and cloud-neutral E-SBOM alongside package SBOMs. | `scan.json`, `esbom.json` |
| **Level 2: PR Governance & Strict Roles (`Moderate Risk`)** | `Develop` → `Distribute` → `Deploy` | PR base-vs-head entitlement diffing; SARIF code-scanning alerts; SHA-256 lens pinning; strict fail-closed IAM/RBAC role exports (no `--allow-inferred`). | `pr-review` diff, `SARIF`, `cce-access-request/v1`, strict `aws-iam.json` / `gcp-iam.yaml` / `azure-rbac.json` |
| **Level 3: Attested & Reconciled (`High Risk`)** | `Develop` → `Distribute` → `Deploy` → `Runtime` | Gate 0 lens regression verification (`cce lens verify`); signed in-toto E-SBOM image attestations; OPA pre-flight check ($$\text{Plane B} \setminus \text{Plane A}$$); runtime audit reconciliation ($$\text{Plane C} \setminus \text{Plane A}$$). | `verdict.json`, signed in-toto E-SBOM attestation, OPA admission verdict, runtime drift alerts |

---

## Appendix A: OpenSSF Gemara Control Objectives (`cncf/toc#1910` Alignment)

Under the **Cloud Native Security Controls Refresh** initiative ([`cncf/toc#1910`](https://github.com/cncf/toc/issues/1910), [`tags/tag-security-and-compliance/initiatives/cloud-native-security-controls-catalog`](https://github.com/cncf/toc/tree/main/tags/tag-security-and-compliance/initiatives/cloud-native-security-controls-catalog)), CNCF TAG Security and Compliance is converting narrative security guidance into machine-readable **[OpenSSF Gemara (`gemara.openssf.org`)](https://gemara.openssf.org/)** Layer 2/3 YAML control catalogs (mapping *Capabilities* → *Threats* → *Control Objectives* → *Assessment Requirements*). The YAML block below defines the five Gemara-compatible E-SBOM control objectives ready for inclusion in the refreshed catalog:

```yaml
# OpenSSF Gemara-compatible Control Catalog Excerpt (for cncf/toc#1910)
catalog:
  id: CNSC-ESBOM
  title: Static Code-to-Cloud Entitlement SBOM (E-SBOM) Controls
  responsible_group: CNCF TAG Security and Compliance (cncf/toc)
  threats:
    - id: THREAT-ESBOM-01
      title: Silent Cloud Privilege Expansion Inside Existing SDK Dependencies
      description: >-
        A commit or AI coding agent introduces new privileged Cloud API calls
        (e.g., secretsmanager:GetSecretValue, sts:AssumeRole) using an already
        installed SDK without modifying package manifests (go.mod, requirements.txt).
    - id: THREAT-ESBOM-02
      title: Tampered or Regressed Custom SDK Wrapper Mapping Rules
      description: >-
        An unpinned remote mapper file or regressed custom lens suppresses
        detection of privileged cloud calls behind internal platform wrappers.
    - id: THREAT-ESBOM-03
      title: Heuristic Permission Guessing in Automated Role Synthesis
      description: >-
        Automated IAM/RBAC generators emit guessed or partial permissions for
        unverified SDK calls, either over-privileging the role or breaking runtime deploys.
    - id: THREAT-ESBOM-04
      title: Cold Failover Path Deletion via Runtime-Only CIEM Pruning
      description: >-
        30-to-90-day runtime audit pruning removes disaster-recovery or failover
        permissions that are present in source code but did not execute in the observation window.

  control_objectives:
    - id: CNSC-ESBOM-01
      title: Pre-Merge Cloud API Call-Site Diffing
      mitigates: [THREAT-ESBOM-01]
      assessment_requirements:
        - id: CNSC-ESBOM-01.1
          description: >-
            CI pipelines MUST extract AST Cloud API call sites on pull requests and
            surface added/removed (provider, resource, operation) tuples before merge.
    - id: CNSC-ESBOM-02
      title: Content-Addressed Custom Lens Pinning
      mitigates: [THREAT-ESBOM-02]
      assessment_requirements:
        - id: CNSC-ESBOM-02.1
          description: >-
            Custom SDK mapping lenses MUST be verified by SHA-256 digest (--mapper-sha256);
            unpinned remote lenses MUST fail closed before rule evaluation.
    - id: CNSC-ESBOM-03
      title: Deterministic Lens Regression Verification (Gate 0)
      mitigates: [THREAT-ESBOM-02]
      assessment_requirements:
        - id: CNSC-ESBOM-03.1
          description: >-
            Modifications to organization mapping lenses MUST pass golden-fixture
            regression verification with zero regressed operation mappings (regressed_count == 0).
    - id: CNSC-ESBOM-04
      title: Fail-Closed Strict Role Derivation
      mitigates: [THREAT-ESBOM-03]
      assessment_requirements:
        - id: CNSC-ESBOM-04.1
          description: >-
            Automated GCP IAM and Azure RBAC role derivation MUST disallow heuristic
            inference (--allow-inferred) and abort role emission if any operation lacks an exact catalog match.
    - id: CNSC-ESBOM-05
      title: Three-Plane Entitlement Reconciliation
      mitigates: [THREAT-ESBOM-01, THREAT-ESBOM-04]
      assessment_requirements:
        - id: CNSC-ESBOM-05.1
          description: >-
            Organizations SHOULD reconcile Granted IAM Policy (Plane B) and Runtime
            Audit Logs (Plane C) against the Static E-SBOM (Plane A) to prune dead privilege (B \ A)
            while preserving cold failover code paths (A \ C).
```

---

## Appendix B: NIST SSDF v1.1 (SP 800-218) Mapping

To align directly with the *Cloud Native Security Whitepaper v2* Appendix (*SSDF v1.1 Mapping*)[^1][^7], **Table 5** maps each Static Code-to-Cloud E-SBOM lifecycle control to the National Institute of Standards and Technology (NIST) Secure Software Development Framework (SSDF) v1.1 (SP 800-218) practices and tasks.

*Table 5: Mapping of Static Code-to-Cloud E-SBOM Controls to NIST SSDF v1.1 (SP 800-218) across the CNSWP v2 Lifecycle.*

| Cloud Native Application Lifecycle (CNSWP v2) | E-SBOM Supply Chain Control (SSCBPv2 / Gemara) | NIST SSDF v1.1 Practices / Tasks |
|---|---|---|
| **1. Develop** — *Security Checks in Development* (`CNSC-ESBOM-01`) | Local and PR-level static AST cloud entitlement scanning (`cce`, `pr-review.yml`); commit-bound `cce-access-request/v1` generation on new cloud APIs. | **PO.3.1**, **PO.3.2**, **PW.1.1**, **PW.4.1**, **PW.7.1**, **PW.7.2** |
| **1. Develop** — *Materials & Custom Lenses* (`CNSC-ESBOM-02`, `03`) | Content-addressed custom lens pinning (`--mapper-sha256`) and deterministic Gate 0 fixture regression verification (`cce lens verify`). | **PO.3.3**, **PO.5.1**, **PW.4.4**, **PW.6.1** |
| **2. Distribute** — *Build Pipeline & Artifacts* (`CNSC-ESBOM-04`) | Immutable `esbom.json` generation in CI; strict fail-closed role synthesis (no `--allow-inferred`); signed in-toto E-SBOM attestation attached to container images. | **PS.1.1**, **PS.2.1**, **PS.3.1**, **PS.3.2**, **PW.6.2** |
| **3. Deploy** — *Pre-Flight Deployment Checks* (`CNSC-ESBOM-05`) | Policy-as-code (OPA) evaluation comparing attested Static E-SBOM ($$\text{Plane A}$$) against Granted IaC/IAM/RBAC Policy ($$\text{Plane B}$$). | **PW.1.2**, **PW.9.1**, **PW.9.2**, **PS.2.1** |
| **4. Runtime** — *Access & Observability* (`CNSC-ESBOM-05`) | Continuous three-plane reconciliation comparing Runtime Cloud Audit Telemetry ($$\text{Plane C}$$) against Static E-SBOM ($$\text{Plane A}$$) and Granted Policy ($$\text{Plane B}$$). | **RV.1.1**, **RV.1.2**, **RV.3.3** |

---

## Appendix C: References and Citations

[^1]: CNCF Technical Advisory Group for Security, *Cloud Native Security Whitepaper v2*, May 2022 (archived repository; succeeded by `cncf/toc/tags/tag-security-and-compliance`). [https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md](https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md)
[^2]: CNCF TAG Security and Compliance, *Charter, Subprojects, and Initiatives in `cncf/toc`* ([`tags/tag-security-and-compliance`](https://github.com/cncf/toc/tree/main/tags/tag-security-and-compliance)), *Cloud Native Security Controls Refresh* ([`cncf/toc#1910`](https://github.com/cncf/toc/issues/1910)), *CNCF Software Supply Chain Insights* ([`cncf/toc#1709`](https://github.com/cncf/toc/issues/1709)), and *Cloud Native AI Security Whitepaper - AI Agents* ([`cncf/toc#1942`](https://github.com/cncf/toc/issues/1942)).
[^3]: OpenSSF / Linux Foundation, *Supply-chain Levels for Software Artifacts (SLSA) Specification v1.0*. [https://slsa.dev/spec/v1.0/](https://slsa.dev/spec/v1.0/)
[^4]: OWASP GenAI Security Project, *OWASP Top 10 for Agentic Applications (LLM06: Excessive Agency)*. [https://genai.owasp.org/llmrisk/llm062025-excessive-agency/](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/)
[^5]: Jerome H. Saltzer and Michael D. Schroeder, *The Protection of Information in Computer Systems*, Proceedings of the IEEE, Vol. 63, No. 9, 1975. [https://web.mit.edu/Saltzer/www/publications/protection/Basic.html](https://web.mit.edu/Saltzer/www/publications/protection/Basic.html)
[^6]: CNCF in-toto Project, *in-toto Attestation Framework Specification*. [https://github.com/in-toto/attestation](https://github.com/in-toto/attestation)
[^7]: National Institute of Standards and Technology (NIST), *Secure Software Development Framework (SSDF) Version 1.1: Recommendations for Mitigating the Risk of Software Vulnerabilities (NIST SP 800-218)*, February 2022. [https://csrc.nist.gov/publications/detail/sp/800-218/final](https://csrc.nist.gov/publications/detail/sp/800-218/final)
