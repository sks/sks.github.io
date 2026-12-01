# Spoken Presentation Script — ASWF Open Source Forum 2027 (Talk B: `cce-action` Static Code-to-Cloud E-SBOM)

**Title:** *Beyond Package SBOMs: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) to Catch AI Coding Agent Privilege Drift in Studio & Cloud Production Pipelines*  
**Duration:** ~18 minutes 30 seconds spoken (+ 1m30s buffer for 20-minute ASWF Session Presentation slot).  
**Slide numbers match [`deck.md`](./deck.md) / [`exports/deck.pdf`](./exports/deck.pdf) (21 slides).**

---

**Slide 1 — Title Slide**

Hello everyone, and thank you to the Academy Software Foundation and the Linux Foundation for having me at Open Source Forum 2027.

I’m Sabith K Soopy, Founding Principal Engineer at StackGen. Today I want to talk about a security blind spot that has opened up in almost every studio and cloud production pipeline over the past year as teams have adopted AI coding assistants and autonomous repo agents—and how we can close it using an open specification and deterministic static AST verification.

---

**Slide 2 — The 4-Line Pull Request Your Package SBOM Missed**

Picture a Python asset-publishing service or a Go render-pipeline worker in your studio.
That service already imports `boto3` or `aws-sdk-go-v2` so it can read shot plates from a single S3 bucket (`s3:GetObject`).

Now an AI coding assistant—or a well-meaning developer using one—opens a pull request that adds four lines of Python: creating a `secretsmanager` client to call `get_secret_value()`, and creating an `sts` client to call `assume_role()`.

Here is the question for your CI/CD security pipeline:
How many lines changed in `requirements.txt`, `go.mod`, or your `rez` package manifest? **Zero.**
How many changes appear in your SPDX or CycloneDX package SBOM diff? **Zero.**
Yet the workload’s cloud blast radius just expanded from reading one shot bucket to extracting secrets and assuming cross-account IAM roles.

---

**Slide 3 — Why Studio & Cloud Pipelines Are Uniquely Exposed**

Why is this hitting digital production and cloud engineering pipelines so hard right now?

First, multi-service cloud SDKs like `boto3`, `aws-sdk-go-v2`, `google-cloud-storage`, and `@azure/storage-blob` are already linked in your baseline container images and virtual environments.
Second, AI coding agents have dropped the marginal effort of wiring a new cloud API call to near zero—and because unit tests mock the cloud client, CI passes green.
Third, when that code deploys to staging or the render farm and fails with `403 AccessDenied`, engineers under a show deadline frequently widen the Terraform or IAM policy to `s3:*` or `secretsmanager:*` just to unblock the job.
In a studio environment governed by MPA and Trusted Partner Network content-security guidelines, where show A’s worker nodes must never read unreleased plates from show B’s S3 bucket, silent cloud privilege drift is a critical vulnerability.

---

**Slide 4 — The Supply-Chain Metadata Gap**

Let’s look honestly at what our current cloud-native supply-chain standards verify.

Package SBOMs—SPDX and CycloneDX—answer which packages and versions are bundled.
Function SBOMs and OpenVEX answer whether code reaches a library symbol affected by a known CVE.
SLSA and in-toto provenance attest who built the artifact and on which runner.
And Infrastructure-as-Code scanners like OPA, Checkov, or Trivy inspect what your Terraform or OpenTofu *grants*—without knowing what your application source code actually *calls*.

None of those four artifacts answers the pre-merge question:
**Which cloud API operations does this commit intend to invoke, and did this pull request expand the workload’s cloud privilege boundary?**

That is the role of an **Entitlement SBOM—or E-SBOM**.

---

**Slide 5 — Diagram: E-SBOM in the CNCF Security Structural Model**

This architecture diagram—from our proposal to CNCF TAG Security and Compliance—maps Static Code-to-Cloud E-SBOMs across the four lifecycle phases (`Develop`, `Distribute`, `Deploy`, and `Runtime`) and connects them to the Three-Plane Verification Triad on the right.

---

**Slide 6 — Think "`git diff` for Cloud API Calls" — Not Compliance PDFs**

Now, let’s address the elephant in the room: does the industry really need another "SBOM" acronym?
If you pitch E-SBOM as another compliance JSON file to archive in an S3 bucket and never read again, engineers will rightfully roll their eyes.

For day-to-day developers and pipeline TDs, an E-SBOM is simply **`git diff` for Cloud API calls**.
Using open-source `tree-sitter` grammars across Python, Go, Java, and JavaScript, we parse the source repository’s Abstract Syntax Tree in ten to eighteen seconds in CI:
- With **zero cloud credentials**.
- With **zero proprietary source code sent to an external LLM**.
- Emitting three deterministic receipts per commit: a primary call-site report (`scan.json`), a cloud-neutral `esbom.json`, and a commit-pinned `cce-access-request/v1` contract.

---

**Slide 7 — Diagram: Source AST to Entitlement Pipeline**

Because the extraction is purely syntactic and symbol-resolved via `tree-sitter`, running the same scan on the same commit SHA produces the exact same entitlement tuples every time—with zero hallucination and zero prompt-injection risk from source-code comments.

---

**Slide 8 — Anatomy of a Deterministic Call-Site Receipt (`scan.json`)**

Here is what an actual call-site receipt looks like inside `scan.json`.
Every detected cloud operation records the canonical `(provider, resource, operation)` tuple—here `("AWS", "secretsmanager", "get_secret_value")`—alongside the exact relative file path, line number, column number, resolved SDK method, call signature, and import path.

When condensed into `cce-access-request/v1`, it stamps the Git commit SHA, the SHA-256 digest of any custom wrapper lens, and an explicit `mapping_source` field distinguishing verified built-in catalog rules (`catalog_mapped`) from organization wrapper rules (`custom_lens`) and heuristic matches (`sdk_inferred`).

---

**Slide 9 — The Three-Plane Cloud Entitlement Verification Triad**

This slide captures the core theoretical contribution of our whitepaper—and why neither static tools nor runtime CloudTrail tools work alone.

We define three planes of cloud entitlement truth:
- **Plane A (Static E-SBOM):** Cloud API operations referenced in the source AST at commit $c$.
- **Plane B (Granted Policy):** Cloud IAM or RBAC permissions granted in Terraform or OpenTofu.
- **Plane C (Runtime Audit):** Cloud API operations actually observed in CloudTrail or audit logs over a 30-to-90-day window.

Notice what happens if you rely only on commercial CloudTrail-based CIEM tools (`Plane B` minus `Plane C`). The tool watches thirty days of logs and says: *"Hey, this service hasn’t called `s3:ListAllMyBuckets` or `verify_failover_buckets()` in thirty days—delete that permission!"*
So you delete it. Two months later, a primary region outage triggers your disaster-recovery failover function—and **failover crashes with `AccessDenied` because your thirty-day runtime window didn't include a disaster!**

When you intersect all three planes:
1. $\text{Plane B} \setminus \text{Plane A}$ identifies **Truly Dead Privilege**—granted in IAM, and zero lines of source code can ever call it. Safe to prune.
2. $\text{Plane A} \setminus \text{Plane C}$ identifies **Cold / Failover Code Paths**—present in source code (`verify_failover_buckets()`), just not executed this month. Never blindly prune without reviewing the function!
3. $\text{Plane C} \setminus \text{Plane A}$ identifies **Unmapped Wrappers or Runtime Credential Compromise**—calls firing in production that don't exist in your compiled source tree.

---

**Slide 10 — Five Supply-Chain Guardrails for High-Trust E-SBOMs**

To make E-SBOMs trustworthy as an automated CI/CD control, we implemented five engineering guardrails in `cce` and our open-source GitHub Action `stackgenhq/cce-action@v1`. Let’s walk through each one.

---

**Slide 11 — Guardrail 1: Separate Evidence Inventory from Strict Role Synthesis**

First: **Evidence inventory and automated role synthesis have opposite failure modes.**

When generating `scan.json` and `esbom.json` for a human security reviewer, you want **maximum recall**. Even if an unfamiliar SDK call is only heuristically matched (`mapping_source: "sdk_inferred"`), you must record it so the reviewer sees the call site.

By contrast, when automatically exporting a deployable GCP custom role (`gcp-iam.yaml`) or Azure RBAC role (`azure-rbac.json`), guessing permissions is dangerous: an inferred permission can silently over-privilege production, while dropping an unmapped operation emits a broken partial role.
Therefore, `cce-action` runs policy export in **strict fail-closed mode** (never passing `--allow-inferred`): if even one entitlement in a repository is `sdk_inferred`, automated role export for that provider fails closed and removes any partial role file, while still publishing `scan.json` and `esbom.json` for human review.

---

**Slide 12 — Guardrail 2 & 3: SHA-256 Lenses & Gate 0 Regression Verification**

Second and third: **How do we handle internal studio and platform SDK wrappers safely?**
In a real studio pipeline, show tools rarely call raw `boto3` directly in every script; they call an internal library like `studio.shot_store.publish_plate()`.

`cce` maps internal wrappers using declarative YAML **lenses** (`--mapper-file`).
However, from a supply-chain perspective, **a lens is security-critical code**: if someone modifies a lens rule, they could blind the scanner to a privileged call.
So Guardrail 2 hashes every local or remote lens with SHA-256 (`--mapper-sha256`), failing closed on any digest mismatch.
And Guardrail 3 implements **Gate 0 (`cce lens verify`)**: whenever a platform team edits their organization lens, Gate 0 scans a pinned fixture tree with both `current.yaml` and `candidate.yaml` and fails CI if any previously mapped cloud entitlement regresses (`regressed-count > 0`).

---

**Slide 13 — Guardrail 4: Live Pull-Request Cloud API Diff (`esbom-reference-demo#1`)**

Fourth: **Shift the review to the pull request that introduced the call.**
In our public reference repository—`github.com/Code-Context-Engine/esbom-reference-demo`, Pull Request #1—we simulate the exact four-line AI coding agent change from Slide 2.
While SPDX and CycloneDX show zero diff, `stackgenhq/cce-action/.github/workflows/pr-review.yml@v1` checks out both the base and head revisions, applies the SHA-256-pinned lens, posts a sticky PR comment flagging `+1 AWS:secretsmanager:get_secret_value` at line 52 and `+1 AWS:sts:assume_role` at line 56, and uploads SARIF alerts to the GitHub Security tab in eighteen seconds.

---

**Slide 14 — Guardrail 5: Where Static AST Analysis Stops (Being Honest)**

Fifth: **Be transparent about where static analysis stops.**
Any security tool that claims static AST parsing solves 100% of IAM is overselling. Our specification explicitly marks three non-goals out of scope:
1. Static ASTs cannot resolve **runtime resource ARNs** injected from environment variables (`os.getenv("SHOT_BUCKET")`). Static analysis gives you deterministic *operation receipts*; your Terraform/OpenTofu and human reviewers scope the target *bucket ARNs*.
2. Static ASTs cannot see **implicit downstream wire calls**—like AWS evaluating `kms:GenerateDataKey` behind the scenes when your code writes to an encrypted S3 bucket.
3. Static E-SBOMs govern the **application code an agent writes**—not the shell or Model Context Protocol (`MCP`) tools the agent executes at runtime on a runner or cluster.

---

**Slide 15 — Diagram: Pairing Build-Time E-SBOMs with Runtime OPA Tool Guardrails**

That third boundary brings us to how the two privilege planes fit together.

---

**Slide 16 — Complementary Plane: Governing Agent Runtime Tool Calls with OPA & AST Shell Analysis**

When you run autonomous coding or SRE agents in your pipeline:
- **Plane 1 (Build-Time E-SBOM via `cce-action`)** verifies what cloud APIs the *committed application code* is allowed to call.
- **Plane 2 (Runtime Tool Governance via Open Policy Agent + `mvdan/sh`)** verifies what *tools and shell commands the agent itself* is allowed to execute during a task.

Instead of fragile regex blocklists that are trivially bypassed by subshells `$(...)` or pipes, our Go runtime parses every agent shell command into a syntax tree with `mvdan/sh`, classifies it into a five-tier severity taxonomy (`ReadOnly`, `LocalMutation`, `RemoteScoped`, `Destructive`, `Forbidden`), and evaluates it in-process against CNCF Graduated project **Open Policy Agent (OPA)**—routing only state-mutating operations to human approval.

---

**Slide 17 — Diagram: 5-Tier AST Shell Severity Gate**

Together, deterministic AST shell parsing at runtime and deterministic AST E-SBOMs at commit time eliminate both classes of agent privilege drift without relying on probabilistic LLM judges.

---

**Slide 18 — Standards Alignment: CNCF TAG Security & Compliance, OpenSSF Gemara & NIST SSDF**

To ensure this is a community standard rather than a single tool, we authored a formal ten-page specification and OpenSSF Gemara control catalog aligned with the new `cncf/toc` TAG Security and Compliance structure:
- Plugging directly into `cncf/toc#1942` (*Cloud Native AI Security Whitepaper — AI Agents*) and `cncf/toc#1709` (*Supply Chain Insights*, which found in April 2026 that rebuilding metadata from project source trees is far more reliable than project-published package SBOMs).
- Providing five machine-readable **OpenSSF Gemara (`gemara.openssf.org`) Layer 2/3 YAML control objectives (`CNSC-ESBOM-01` through `CNSC-ESBOM-05`)** for `cncf/toc#1910` (*Cloud Native Security Controls Catalog Refresh*), mapped to NIST SSDF v1.1 (SP 800-218).

---

**Slide 19 — Drop-In GitHub Actions Adoption in 15 Lines of YAML**

You can adopt pull-request Cloud API diffing today in fifteen lines of GitHub Actions YAML using `stackgenhq/cce-action/.github/workflows/pr-review.yml@v1`.
Start with `fail-new: false` so developers get sticky PR visibility and SARIF findings without blocking builds, then flip `fail-new: true` once your baseline `cce-access-request/v1` contract is established.

---

**Slide 20 — Five Takeaways for Your Studio & Platform Security Team**

To wrap up, five takeaways to bring back to your team:
1. Remember that SPDX and CycloneDX package SBOMs show zero diff when an AI agent adds privileged calls using an already-installed cloud SDK.
2. Treat Cloud API diffs like `git diff` on every pull request so privilege drift is caught before staging fails with `AccessDenied`.
3. Use the **Three-Plane Entitlement Triad** ($\text{Plane A: Static AST} \cap \text{Plane B: Granted IAM} \cap \text{Plane C: Runtime Audit}$) so 30-day CloudTrail pruning never deletes cold disaster-recovery failover paths.
4. Separate maximum-recall evidence reporting (`esbom.json`) from strict fail-closed role synthesis.
5. Pin internal studio/platform SDK wrapper lenses with SHA-256 and Gate 0 fixture regression tests.

---

**Slide 21 — Thank You & Open-Source Reference Links**

All of our artifacts—the interactive E-SBOM explorer at `code-context-engine.github.io`, the live reference repository and Pull Request #1 diff at `github.com/Code-Context-Engine/esbom-reference-demo`, the open-source GitHub Action `stackgenhq/cce-action`, and the full ten-page CNCF TAG Security and OpenSSF Gemara whitepaper draft on `productionnotes.dev`—are live and open for your feedback.

Thank you, and I’d be glad to take your questions!
