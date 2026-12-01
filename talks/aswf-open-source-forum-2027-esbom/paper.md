# Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Deterministic AST Verification to Prevent AI Coding Agent Privilege Drift in Cloud Production Pipelines

**Author:** Sabith K Soopy (Founding Principal Engineer, StackGen; `@sks`)  
**Venue:** Academy Software Foundation (ASWF) Open Source Forum 2027 (The Linux Foundation), Los Angeles, CA  
**Track:** AI and Machine Learning / New Pipeline Tools and Technologies  
**Open-Source & Standards Artifacts:**
- **Interactive Specification Portal:** [`https://code-context-engine.github.io/`](https://code-context-engine.github.io/)
- **Reference Implementation & Live Pull Request #1 Diff:** [`github.com/Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo) ([PR #1](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1))
- **Open-Source GitHub Action (Apache-2.0):** [`github.com/stackgenhq/cce-action`](https://github.com/stackgenhq/cce-action) ([GitHub Marketplace Verified Action `v0.3.1`](https://github.com/marketplace/actions/stackgen-cce-scan))
- **Static Code-to-Cloud E-SBOM Whitepaper Specification:** [`productionnotes.dev/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/`](https://productionnotes.dev/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/)

---

## Abstract

Software supply chain security frameworks—including Software Package Data Exchange (`SPDX`), `CycloneDX`, Vulnerability Exploitability eXchange (`OpenVEX`), and Supply-chain Levels for Software Artifacts (`SLSA`)—verify artifact provenance and package dependency graphs, yet remain structurally blind to **declared cloud capability intent**. In modern studio digital-production pipelines, cloud render farms, and microservice architectures, multi-service cloud software development kits (SDKs) such as `boto3` (Python), `aws-sdk-go-v2` (Go), `google-cloud-storage`, and `@azure/storage-blob` are already present in the baseline dependency manifest. When a developer or AI coding agent introduces new high-privilege cloud API calls (e.g., `secretsmanager.get_secret_value()`, `sts.assume_role()`, or cross-show bucket enumeration) using an already-installed SDK, package manifests (`requirements.txt`, `go.mod`, `package.json`, `rez` packages) do not change, causing package SBOM diffs to report **zero delta** while the workload's cloud privilege perimeter expands. Conversely, relying solely on 30-to-90-day runtime cloud audit logs (CloudTrail-only Cloud Infrastructure Entitlement Management / `CIEM`) to prune IAM policies routinely deletes cold disaster-recovery and regional-failover code paths that did not execute during the observation window.

This paper introduces **Static Code-to-Cloud Entitlement Software Bills of Materials (E-SBOMs)** and the **Three-Plane Cloud Entitlement Verification Triad**, a vendor-neutral specification and reference CI/CD verification pipeline aligned with the Cloud Native Security Whitepaper v2 lifecycle, **[OpenSSF Gemara](https://gemara.openssf.org/)**, and **NIST SSDF v1.1 (SP 800-218)**. Using deterministic `tree-sitter` Abstract Syntax Tree (`AST`) analysis across Python, Go, Java, and JavaScript/TypeScript, our open-source toolchain (`cce` and `stackgenhq/cce-action@v1`) extracts commit-pinned `(provider, resource, operation)` call-site receipts (`scan.json`, `esbom.json`, `cce-access-request/v1`) in $10\text{--}18\text{ seconds}$ with zero cloud credentials and zero external LLM calls. We formalize five supply-chain guardrails—(1) strict fail-closed IAM/RBAC role derivation, (2) SHA-256-pinned declarative lenses for internal studio/platform SDK wrappers, (3) Gate 0 deterministic fixture regression verification (`cce lens verify`), (4) pull-request Cloud API diff gates with SARIF integration, and (5) explicit static-vs-runtime trust boundaries—and show how build-time E-SBOMs pair with runtime Open Policy Agent (`OPA`) and AST shell tool classification (`mvdan/sh`) to provide defense-in-depth governance for AI-assisted engineering pipelines.

---

## 1. Introduction: The Package SBOM Blind Spot in AI-Assisted Pipelines

Across motion picture visual effects (VFX), animation, digital content creation, and cloud-native platform engineering, two structural shifts have converged:
1. **Cloud-Hosted Asset & Render Pipelines:** Studios and enterprises store sensitive pre-release media assets, OpenUSD scene graphs, shader caches, and proprietary model weights in cloud object storage (Amazon S3, Google Cloud Storage, Azure Blob Storage) governed by strict project-isolation mandates (such as the Motion Picture Association Content Security Program and Trusted Partner Network / `TPN` guidelines).
2. **AI Coding Assistants and Autonomous Repository Agents:** Technical directors (`TDs`), pipeline engineers, and platform developers increasingly use AI coding assistants and autonomous agents to author Python, Go, Java, and JavaScript pipeline services.

While AI coding agents dramatically accelerate feature delivery, they reduce the marginal friction of introducing new cloud API calls to near zero. Because almost every cloud-connected worker or microservice already depends on a multi-service cloud SDK (`boto3`, `aws-sdk-go-v2`, `@google-cloud/*`, `@azure/*`), an AI agent can add calls to retrieve secrets (`secretsmanager:GetSecretValue`), decrypt keys (`kms:Decrypt`), or assume cross-account roles (`sts:AssumeRole`) without modifying a single line in `requirements.txt` or `go.mod`.

| Supply Chain Artifact | Industry Standard | Granularity | Example Metadata Record | Detects New `sts:AssumeRole` Call in Pre-Existing SDK? |
|---|---|---|---|---|
| **Package SBOM** | SPDX / CycloneDX | Package / Module | `pkg:pypi/boto3@1.35.0` | **No** (`requirements.txt` / `go.mod` unchanged) |
| **Function SBOM / VEX** | f-SBOM / OpenVEX | Library Symbol | `urllib3.PoolManager.urlopen` | **No** (tracks CVE vulnerability reachability, not cloud APIs) |
| **Build Provenance** | SLSA v1.0 / in-toto | Build Invocation | `https://slsa.dev/provenance/v1` | **No** (attests builder identity, not source SDK calls) |
| **IaC Policy Scan** | OPA / Checkov / Trivy | Terraform / OpenTofu | `aws_iam_role_policy` allows `s3:*` | **No** (inspects granted policy, not application source code) |
| **Entitlement SBOM (E-SBOM)** | **Proposed (`esbom.json` / `cce-access-request/v1`)** | **Source AST Call Site** | **`("AWS", "sts", "assume_role")` at `src/payments_service.py:56`** | **Yes (flags newly added capability tuple on the PR)** |

Because unit tests typically mock cloud SDK clients, a pull request introducing unauthorized or unexpected cloud API calls passes CI undetected. When the service subsequently fails in staging or on the render farm with `HTTP 403 AccessDenied`, engineers under production deadlines frequently broaden the workload's IAM role to wildcard permissions (`s3:*`, `secretsmanager:*`), permanently eroding least-privilege isolation.

---

## 2. Formal Model: The Three-Plane Cloud Entitlement Verification Triad

To reason rigorously about least-privilege cloud authorization across build, deployment, and runtime phases, we define three finite sets of normalized capability tuples $e = \langle p, r, a \rangle \in \mathcal{E}$ (where $p$ denotes cloud provider namespace, $r$ denotes service/resource type, and $a$ denotes canonical operation) for a workload deployed at Git commit digest $c$ and observed over runtime audit window $W$:

$$\begin{aligned}
\text{Plane A (Static E-SBOM)} \quad \mathcal{A}(c) &= \{ e \in \mathcal{E} \mid e \text{ is statically resolved in the source AST at commit } c \} \\
\text{Plane B (Granted Policy)} \quad \mathcal{B}(c) &= \{ e \in \mathcal{E} \mid e \text{ is permitted by the IAM/RBAC policy bound to the workload at } c \} \\
\text{Plane C (Runtime Audit)} \quad \mathcal{C}(W) &= \{ e \in \mathcal{E} \mid e \text{ is observed in cloud audit telemetry (e.g., CloudTrail) over window } W \}
\end{aligned}$$

### 2.1 Why Two-Plane (CloudTrail-Only CIEM) Pruning Breaks Disaster Recovery

Commercial Cloud Infrastructure Entitlement Management (`CIEM`) platforms typically compute only the runtime-to-policy difference $\mathcal{B}(c) \setminus \mathcal{C}(W)$ over a rolling window $W \in [30, 90]\text{ days}$ and recommend revoking every permission not observed in $\mathcal{C}(W)$.

However, production systems contain critical **low-frequency code paths**—such as cross-region disaster-recovery failover (`verify_failover_buckets()`), quarterly key rotation hooks, or emergency circuit-breaker drains—that reside in the compiled source tree $\mathcal{A}(c)$ but do not execute during a nominal 30-day window ($\mathcal{A}_{\text{failover}}(c) \cap \mathcal{C}(W) = \emptyset$). Blindly revoking $\mathcal{B}(c) \setminus \mathcal{C}(W)$ strips the permissions required by $\mathcal{A}_{\text{failover}}(c)$, causing disaster recovery to fail with `AccessDenied` during an actual outage.

### 2.2 Set-Theoretic Reconciliation Across All Three Planes

Intersecting $\mathcal{A}(c)$, $\mathcal{B}(c)$, and $\mathcal{C}(W)$ yields four actionable diagnostic partitions:

| Partition | Set Expression | Operational Meaning & Automated Action |
|---|---|---|
| **1. Undeclared / Unprivileged Code Intent** | $\mathcal{A}(c) \setminus \mathcal{B}(c) \neq \emptyset$ | **Pre-Deploy Drift / Guaranteed Runtime `AccessDenied`:** Commit $c$ invokes cloud operations not granted in IaC policy $\mathcal{B}(c)$. Block merge or trigger an explicit `cce-access-request/v1` IAM review on the pull request. |
| **2. Truly Dead Granted Privilege** | $\mathcal{B}(c) \setminus (\mathcal{A}(c) \cup \mathcal{C}(W)) \neq \emptyset$ | **Safe to Prune:** Permission is granted in IAM $\mathcal{B}(c)$, never executed in runtime window $W$, and **no call site in source tree $\mathcal{A}(c)$ can invoke it**. |
| **3. Cold / Failover Source Paths** | $(\mathcal{A}(c) \cap \mathcal{B}(c)) \setminus \mathcal{C}(W) \neq \emptyset$ | **Protected Cold Path:** Present in source AST $\mathcal{A}(c)$ (with exact `file:line` receipt) and granted in $\mathcal{B}(c)$, but unexercised in window $W$. **Do NOT auto-prune via CIEM** without first verifying or retiring the source function. |
| **4. Unmapped Wrapper or Runtime Anomaly** | $\mathcal{C}(W) \setminus \mathcal{A}(c) \neq \emptyset$ | **Shadow Capability or Credential Abuse:** Executed at runtime in CloudTrail, but absent from static E-SBOM $\mathcal{A}(c)$. Indicates either an unmapped dynamic wrapper (requiring a custom YAML lens) or compromised container credentials executing out-of-band API calls. |

---

## 3. Deterministic AST Extraction and Artifact Schemas

Unlike probabilistic large language model (`LLM`) code reviewers—which suffer from non-determinism, context-window truncation, prompt injection via source comments, and data-exfiltration constraints—our reference implementation (`cce >= 0.0.38` and `stackgenhq/cce-action@v1`) extracts E-SBOMs deterministically using [`tree-sitter`](https://tree-sitter.github.io/tree-sitter/) concrete syntax trees across **Go, Python, Java, and JavaScript/TypeScript**.

A single CI invocation executes locally on a standard Linux runner in $10\text{--}18\text{ seconds}$ with **zero cloud credentials** and emits three artifacts:

### 3.1 Primary Call-Site Evidence Receipt (`scan.json`)

Every resolved cloud SDK or lensed wrapper invocation is recorded with deterministic source coordinates. For example, scanning `aws-samples/aws-lambda-extensions` (313 files) at commit `cfed93e212d6415115d6a0a8a10885cded5a2b3b` yields:

```json
{
  "files_scanned": 313,
  "summary": {
    "total_entitlements": 10,
    "by_provider": { "AWS": 10 }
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
    }
  ]
}
```

### 3.2 Commit-Pinned Access-Request Contract (`cce-access-request/v1`)

To integrate with policy-as-code engines (such as Open Policy Agent) and pull-request approval workflows, `cce access-request` deduplicates raw call sites into a commit-bound contract stamping both the Git commit digest and the SHA-256 hash of any active custom lens:

```json
{
  "schema": "cce-access-request/v1",
  "service": "esbom-reference-demo",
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
      "provider": "TECH_DEBT",
      "resource": "requests",
      "operation": "get",
      "call_site_count": 1,
      "mapping_source": "custom_lens"
    }
  ]
}
```

---

## 4. Five Supply-Chain Guardrails for High-Trust E-SBOM Pipelines

### 4.1 Guardrail 1: Separating Maximum-Recall Inventory from Strict Fail-Closed Role Derivation

A foundational invariant of our specification is that **evidence reporting and automated role synthesis have opposite failure modes**:
- **Evidence Inventory (`scan.json`, `esbom.json`):** Must maximize recall. If a developer invokes an experimental or unrecognized SDK method that can only be matched heuristically (`mapping_source: "sdk_inferred"`), the call site MUST appear in the E-SBOM so human reviewers can inspect it.
- **Role Synthesis (`gcp-iam.yaml`, `azure-rbac.json`):** Must never guess permissions into production. Emitting an inferred permission risks silent over-privilege, whereas silently omitting an unmapped operation produces a broken partial role.

Consequently, `stackgenhq/cce-action` invokes `cce policy export` strictly without `--allow-inferred`. If any detected entitlement for GCP or Azure requires heuristic inference, role export for that provider exits non-zero and purges any partial role output file while preserving `scan.json` and `esbom.json`. We validate this invariant across five automated CI regression suites (`tests/strict-policy-export.sh`):

| Test Suite | Input Call Sites | `scan.json` & `esbom.json` | Synthesized Role Output (`gcp-iam.yaml` / `azure-rbac.json`) |
|---|---|---|---|
| `unknown-gcp` | `DefinitelyUnknown` operation | Emitted ($1$ `sdk_inferred` row) | **Fails closed** (no file emitted; output path empty) |
| `mixed-gcp` | Valid `storage.Get` + `DefinitelyUnknown` | Emitted ($2$ rows) | **Fails closed** (refuses to emit partial role) |
| `catalog-gcp` | Catalog-verified `storage.Get` | Emitted ($1$ `catalog_mapped` row) | **Emits `gcp-iam.yaml`** (`storage.objects.get`) |
| `mixed-azure` | Valid `getBlobClient` + unknown op | Emitted ($2$ rows) | **Fails closed** (refuses to emit partial Azure RBAC JSON) |
| `catalog-azure` | Catalog-verified `getBlobClient` | Emitted ($1$ `catalog_mapped` row) | **Emits `azure-rbac.json`** (`.../blobs/read`) |

### 4.2 Guardrail 2: Content-Addressed Custom Wrapper Lenses (`--mapper-sha256`)

Studio and enterprise engineering platforms routinely encapsulate cloud SDKs behind internal domain libraries (for example, `studio.shot_store.publish_plate()` or `internal/platform/secretstore`). `cce` resolves internal facades via declarative YAML **lenses** (`--mapper-file`). Because a tampered or misconfigured lens could suppress detection of privileged operations, `cce-action` enforces cryptographic lens integrity:
1. Repository-local lenses are hashed with SHA-256 prior to execution (`--mapper-file "$lens" --mapper-sha256 "$actual_sha"`), exporting `lens-file-sha256` into build provenance.
2. Remote lenses require `https://` and a mandatory `lens-sha256` input; digest mismatches fail closed prior to YAML parsing.
3. Setting `lens-required: true` executes an unlensed baseline scan and diffs it against the lensed scan (`cce diff baseline.json scan.json --mode tuple`), failing the build if the custom lens contributes zero unique capability mappings.

### 4.3 Guardrail 3: Gate 0 Deterministic Lens Regression Verification (`cce lens verify`)

To prevent modifications to an organization-wide lens from silently breaking existing wrapper rules, `stackgenhq/cce-action/lens-verify@v1` implements **Gate 0**: scanning a pinned reference fixture repository with both `current.yaml` and `candidate.yaml`, computing the tuple delta, emitting `verdict` (`ok` or `regression`), `newly-mapped-count`, and `regressed-count`, and uploading the forensic diff artifact even when exiting non-zero on regression.

### 4.4 Guardrail 4: Pull-Request Cloud API Diff Gates (`pr-review.yml`)

In [`Code-Context-Engine/esbom-reference-demo#1`](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1), an AI coding agent branch (`feat/ai-agent-privilege-escalation`) adds `+4 / -0` lines calling `secretsmanager.get_secret_value()` and `sts.assume_role()`. While `requirements.txt` and package SBOMs show zero diff, the reusable workflow `stackgenhq/cce-action/.github/workflows/pr-review.yml@v1` scans both the base and head worktrees, posts a sticky pull-request diff table flagging the newly added operations with exact line numbers, and uploads Static Analysis Results Interchange Format (`SARIF`) alerts to GitHub Code Scanning in $18\text{ seconds}$.

### 4.5 Guardrail 5: Explicit Static-vs-Runtime Trust Boundaries & Complementary OPA Agent Guardrails

A rigorous specification must define its non-goals:
1. **Runtime Resource Identifiers:** When resource ARNs (bucket names, KMS key IDs) are injected at runtime via environment variables, static AST analysis identifies the required *operations* (`s3:GetObject`), while Infrastructure-as-Code and human reviewers scope the target *resource ARNs*.
2. **Implicit Downstream Cloud Wire Checks:** A single client SDK call (e.g., `s3.put_object()` to a KMS-encrypted bucket) triggers implicit provider-side checks (`kms:GenerateDataKey`) that do not appear in the application AST.
3. **Orthogonal Runtime Agent Tool-Call Plane:** Static E-SBOMs govern the *application code an AI agent writes*. Governing the *MCP and shell tool calls an autonomous agent executes at runtime* requires an orthogonal Policy Decision Point: in our production Go agent runtime, we pair build-time E-SBOM verification with in-process **Open Policy Agent (`OPA`)** authorization and deterministic shell AST classification (`mvdan/sh`), categorizing agent commands into a 5-tier severity taxonomy (`ReadOnly`, `LocalMutation`, `RemoteScoped`, `Destructive`, `Forbidden`) and routing state-mutating actions to human-on-the-loop approval gates.

---

## 5. Standards Integration: OpenSSF Gemara and NIST SSDF v1.1

Table 2 summarizes the five machine-readable **[OpenSSF Gemara (`gemara.openssf.org`)](https://gemara.openssf.org/)** Layer 2/3 control objectives defined in our full specification and their mapping to **NIST SSDF v1.1 (SP 800-218)**:

| Gemara Control ID | Control Objective Title | Lifecycle Phase | NIST SSDF v1.1 Task | Automated Verification Artifact |
|---|---|---|---|---|
| **`CNSC-ESBOM-01`** | Commit-Bound Static Cloud Entitlement Inventory | `Develop` / `Build` | `PO.3.2`, `PS.3.2` | `scan.json`, `esbom.json`, `cce-access-request/v1` |
| **`CNSC-ESBOM-02`** | Pre-Merge Pull-Request Cloud Capability Drift Gate | `Develop` | `PW.4.1`, `PW.7.2` | `pr-review.yml` JSON/Markdown diff + GitHub SARIF |
| **`CNSC-ESBOM-03`** | Content-Addressed Wrapper Lens Pinning & Gate 0 Regression | `Materials` / `Build` | `PO.3.1`, `PW.8.2` | `--mapper-sha256` digest check + `cce lens verify` |
| **`CNSC-ESBOM-04`** | Strict Fail-Closed IAM/RBAC Role Derivation Boundary | `Distribute` / `Deploy` | `PW.1.1`, `PW.6.2` | `cce policy export` (`--format gcp-iam`, `azure-rbac`, `k8s-rbac`, `gemara-log`; no `--allow-inferred`) |
| **`CNSC-ESBOM-05`** | Three-Plane Entitlement Reconciliation ($\mathcal{A} \cap \mathcal{B} \cap \mathcal{C}$) | `Deploy` / `Runtime` | `RV.1.1`, `RV.1.2` | `cce reconcile --esbom esbom.json --granted granted-iam.json --runtime cloudtrail.json` triad diff report |

---

## References

1. Sabith K Soopy, *"Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Cloud Native Whitepaper Specification,"* Production Notes & `Code-Context-Engine/esbom-reference-demo`, November 2026. [https://productionnotes.dev/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/](https://productionnotes.dev/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/)
2. Sabith K Soopy, *"Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Closing the Cloud Privilege Gap That Package SBOMs Miss,"* Production Notes, November 2026. [https://productionnotes.dev/blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/](https://productionnotes.dev/blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/)
3. Sabith K Soopy, *"Why System Prompts Fail: Deterministic AI Agent Guardrails with Open Policy Agent (OPA) and Five-Tier AST Shell Severity in Go,"* Production Notes, October–November 2026. [https://productionnotes.dev/blog/why-opa-for-ai-agent-guardrails/](https://productionnotes.dev/blog/why-opa-for-ai-agent-guardrails/)
4. CNCF Cloud Native Security Whitepaper v2 and Software Supply Chain Best Practices v2 (SSCBPv2). [https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md](https://github.com/cncf/tag-security/blob/main/community/resources/security-whitepaper/v2/cloud-native-security-whitepaper.md)
5. OpenSSF Gemara Project, *Governance, Risk, and Compliance Modeling Schema (`gemara.openssf.org`)*. [https://gemara.openssf.org/](https://gemara.openssf.org/)
6. NIST, *Secure Software Development Framework (SSDF) Version 1.1 (NIST SP 800-218)*, February 2022. [https://csrc.nist.gov/publications/detail/sp/800-218/final](https://csrc.nist.gov/publications/detail/sp/800-218/final)
