# Speaker Notes & Sessionize CFP Package — ASWF Open Source Forum 2027 (Talk B: `cce-action` Static Code-to-Cloud E-SBOM)

- **Event:** [Academy Software Foundation (ASWF) Open Source Forum 2027](https://events.linuxfoundation.org/aswf-open-source-forum/) (Linux Foundation)
- **Date & Location:** Thursday, February 18, 2027 · Los Angeles, CA (In-Person; recorded and published on Linux Foundation / ASWF YouTube)
- **CFP Portal:** [https://sessionize.com/open-source-forum-2027/](https://sessionize.com/open-source-forum-2027/)
- **CFP Close Date:** Sunday, December 6, 2026 at 11:59 PM PST
- **Slides Due Date:** Tuesday, February 16, 2027
- **Event Theme:** *"New Technologies Impacting Studios"*
- **Recommended Sessionize Track:** *AI and Machine Learning* (or *New Pipeline Tools and Technologies*)
- **Recommended Session Format:** **Session Presentation (20 minutes)** *(also includes a 10-minute Lightning Talk cut below)*

---

## 1. Ready-to-Paste Sessionize CFP Fields (Tailored for ASWF Program Committee)

### Session Title (Option 1 — Studio & AI Coding Agent Security Framing — Recommended for ASWF)
> **Beyond Package SBOMs: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) to Catch AI Coding Agent Privilege Drift in Studio & Cloud Pipelines**

### Session Title (Option 2 — Short / Standards-Focused)
> **`git diff` for Cloud API Calls: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) for AI-Assisted Production Pipelines**

### Session Abstract (20-Minute Session Presentation — Copy-Paste into Sessionize)
> Suppose a studio asset microservice or cloud render-pipeline tool already imports `boto3` (Python) or `aws-sdk-go-v2` (Go) to read shot plates from one S3 bucket, and an AI coding assistant adds four lines calling `secretsmanager.get_secret_value()` and `sts.assume_role()`. Because `requirements.txt`, `rez` package manifests, and `go.mod` did not change, your SPDX and CycloneDX package SBOM diffs report zero changes—while the workload's cloud blast radius silently expands to secret extraction and cross-account role assumption. Worse, relying solely on 30-day runtime CloudTrail logs to prune IAM roles deletes cold disaster-recovery and failover code paths right before an outage.
>
> This session introduces Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) and the Three-Plane Entitlement Verification Triad (Plane A: Static Code AST Intent at commit SHA; Plane B: Granted Terraform/OpenTofu IAM Policy; Plane C: Runtime Cloud Audit Logs), aligned with our open specification proposed to CNCF TAG Security and Compliance and OpenSSF Gemara (`CNSC-ESBOM-01`–`05`). Using open-source `tree-sitter` AST parsing across Python, Go, Java, and JavaScript (`stackgenhq/cce-action@v1` and `Code-Context-Engine/esbom-reference-demo`), we demonstrate how to extract deterministic `(provider, resource, operation)` call-site receipts on every pull request in 10–18 seconds with zero cloud credentials, how SHA-256-pinned custom lenses and Gate 0 fixture tests (`cce lens verify`) map internal studio SDK wrappers without supply-chain tampering, and why automated IAM/RBAC role synthesis must fail closed on inferred permissions.

### Lightning Talk Abstract (10-Minute Cut — If Submitting as a 10-Min Lightning Talk)
> When an AI coding assistant adds `secretsmanager.get_secret_value()` or `sts.assume_role()` to a Python or Go pipeline service that already imports `boto3` or `aws-sdk-go-v2`, SPDX and CycloneDX package SBOMs show zero diff. In this 10-minute lightning talk, we introduce Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) and the Three-Plane Entitlement Triad (`code-context-engine.github.io`, aligned with CNCF TAG Security and OpenSSF Gemara). We show how deterministic `tree-sitter` AST parsing in CI (`stackgenhq/cce-action@v1`) flags cloud capability drift on pull requests in 15 seconds with zero cloud credentials—and prevents 30-day CloudTrail pruning from deleting cold failover paths.

---

## 2. Answers to the 3 Linux Foundation CFP Guide Questions (Paste into Sessionize "Notes to Organizers")

1. **What are you hoping to get from your presentation?**
   > We are seeking technical feedback from studio security leaders (MPA/TPN content-security practitioners), Open Source Program Office (OSPO) leads, and pipeline architects on our vendor-neutral **Static Code-to-Cloud Entitlement SBOM (E-SBOM)** schema (`esbom.json` / `cce-access-request/v1`) and OpenSSF Gemara control catalog (`CNSC-ESBOM-01` through `CNSC-ESBOM-05`), particularly around mapping custom studio Python/C++/Go asset-pipeline SDK wrappers via declarative SHA-256-pinned YAML lenses.
2. **What do you expect the audience to gain from your presentation?**
   > Attendees will leave with:
   > - A clear mental model of the **Package SBOM Blind Spot** in AI-assisted software development—why SPDX, CycloneDX, SLSA, and OpenVEX cannot detect new privileged cloud SDK calls inside pre-existing dependencies.
   > - The **Three-Plane Entitlement Verification Triad** ($\text{Plane A: Static AST} \cap \text{Plane B: Granted IAM} \cap \text{Plane C: Runtime Audit}$), showing how to prune truly dead IAM privileges ($\text{Plane B} \setminus \text{Plane A}$) without breaking cold disaster-recovery failover paths ($\text{Plane A} \setminus \text{Plane C}$).
   > - Five practical supply-chain guardrails they can adopt immediately: (1) strict fail-closed role derivation, (2) SHA-256-pinned wrapper lenses, (3) Gate 0 deterministic lens regression tests, (4) 15-second pull-request Cloud API diff gates with SARIF output, and (5) combining build-time E-SBOMs with runtime Open Policy Agent (OPA) + AST shell tool guardrails for autonomous agents.
3. **How will your presentation help better the ecosystem?**
   > As studios and open-source foundations adopt AI coding assistants across Python, Go, and JS toolchains, least-privilege cloud isolation between projects, shows, and shared storage buckets becomes critical. Our work contributes a vendor-neutral specification, an OpenSSF Gemara Layer 2/3 YAML control catalog (`cncf/toc#1910` / `#1942`), a public interactive reference portal (`code-context-engine.github.io`), a runnable reference demo (`github.com/Code-Context-Engine/esbom-reference-demo`), and an open-source GitHub Action (`github.com/stackgenhq/cce-action`, Apache-2.0) that any project can run in CI with zero cloud credentials and zero vendor lock-in.

---

## 3. Block Timing Breakdown (20-Minute Session Presentation vs. 10-Minute Lightning Cut)

| Slide(s) | Section / Topic | 20-Min Session Timing | 10-Min Lightning Cut |
| :---: | :--- | :---: | :---: |
| **1–2** | Title & The 4-Line AI Agent PR That Package SBOMs Missed | `01:40` | `01:15` (Keep) |
| **3** | Why Studio & Cloud Pipelines Are Uniquely Exposed (Show/Bucket Isolation) | `00:55` | `00:45` (Keep) |
| **4–5** | The Supply-Chain Metadata Gap Table (SPDX/VEX/SLSA vs. E-SBOM) & Diagram | `01:55` | `01:15` (Slide 4 only) |
| **6–8** | "`git diff` for Cloud API Calls": `tree-sitter` AST → `scan.json` & `cce-access-request/v1` | `02:30` | `01:30` (Slides 6 & 8) |
| **9** | The Three-Plane Cloud Entitlement Triad (Why CloudTrail-Only CIEM Breaks Failover) | `01:15` | `01:15` (Keep) |
| **10–11** | Guardrail 1: Separating Evidence Inventory (`sdk_inferred`) from Fail-Closed Role Synthesis | `01:45` | `01:00` (Slide 11 only) |
| **12** | Guardrails 2 & 3: SHA-256 Custom Wrapper Lenses & Gate 0 Fixture Verification | `00:55` | `00:45` (Keep) |
| **13** | Guardrail 4: Live Pull-Request Cloud API Diff (`esbom-reference-demo#1`) | `00:55` | `00:45` (Keep) |
| **14** | Guardrail 5: Where Static AST Analysis Stops (3 Explicit Non-Goals) | `01:00` | `00:40` (Keep) |
| **15–17** | Complementary Runtime Plane: Open Policy Agent (OPA) + 5-Tier AST Shell Guardrails | `02:15` | *Skip in 10m cut* |
| **18** | Standards Alignment: CNCF `cncf/toc`, OpenSSF Gemara (`CNSC-ESBOM-01`–`05`), NIST SSDF | `00:50` | *Skip in 10m cut* |
| **19–21** | 15-Line GitHub Action YAML, 5 Takeaways & Open-Source Reference Links | `02:10` | `00:50` (Slide 20–21) |
| **Total** | **Spoken Presentation + Buffer** | **`18:05` (+ 1m55s Q&A/buffer)** | **`10:00`** |

---

## 4. Q&A Crib Sheet for Studio CISOs, OSPO Leads & Pipeline Architects

| Likely Question from ASWF Audience | Crisp, Evidence-Backed Answer |
| :--- | :--- |
| **"Our studio pipeline wraps `boto3` / GCS / Azure Blob inside an internal Python `shotgrid_storage` library. How does static AST scanning see through our wrapper?"** | That is exactly what **Custom Lenses (`.cce/studio-lens.yaml`)** and **Gate 0 (`cce lens verify`)** solve. You declare your internal wrapper signatures once in a YAML lens file, pin its SHA-256 digest (`--mapper-sha256`), and test it against a fixture directory in CI (`Gate 0`). Every downstream pipeline repo that calls `shotgrid_storage.publish_plate()` automatically resolves to the underlying S3/GCS/Blob entitlement tuple. |
| **"Why not use an LLM in CI to read the PR diff and guess what IAM permissions changed?"** | Two reasons: (1) Determinism and auditability—an LLM gives probabilistic answers and can be prompt-injected by comments in source code, whereas a `tree-sitter` AST parse is 100% deterministic and reproducible at a commit SHA; (2) Privacy and speed—`cce` parses 300+ files locally in ~10 seconds without sending proprietary studio code to an external model API. |
| **"How does this relate to runtime agent sandboxing when an AI agent runs commands on a developer workstation or build runner?"** | They are two orthogonal privilege planes. **Static E-SBOM (`cce-action`)** governs the *application code the agent writes* before it deploys to the cloud. **Open Policy Agent (OPA) + `mvdan/sh` AST shell classification** governs the *MCP and shell tool calls the agent executes at runtime*. You need both planes for defense in depth. |

---

## 5. Tailored CFP Variants for Other Open Conferences Mapped to Talk B (`#2 TechMentor`, `#4 SunSecCon`, `#6 BSidesSF`, `#7 BSides San Diego`, `#8 AI & Copilot Summit`, `#15 OWASP BASC`)

### Variant B — Premier Security & AppSec Track (`#6 BSidesSF 2027` San Francisco, closes Dec 20; `#7 BSides San Diego 2027`, closes Dec 20; `#15 OWASP BASC 2027` Boston, closes Jan 15; `#4 SunSecCon 2027` Pasadena, closes Dec 15)
- **CFP Links:** [pretalx.com/bsidessf-2027/cfp](https://pretalx.com/bsidessf-2027/cfp) · [sessionize.com/bsides-san-diego-2027](https://sessionize.com/bsides-san-diego-2027/) · [sessionize.com/owasp-basc-2027](https://sessionize.com/owasp-basc-2027/) · [sunseccon.org/2027/cfp](https://www.sunseccon.org/2027/cfp)
- **Title:** *Beyond Package SBOMs: Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) to Catch AI Coding Agent Privilege Drift in CI/CD*
- **Abstract (Copy-Paste):**
  > Suppose a microservice already imports `boto3` or `aws-sdk-go-v2` to read from one S3 bucket, and an AI coding assistant adds four lines calling `secretsmanager.get_secret_value()` and `sts.assume_role()`. Because `requirements.txt` and `go.mod` did not change, your SPDX and CycloneDX package SBOM diffs report zero changes—while the workload's cloud blast radius silently expands to secret extraction and cross-account role assumption. Worse, relying solely on 30-day CloudTrail logs (CIEM) to prune IAM roles deletes cold disaster-recovery failover functions right before an outage.
  >
  > This talk introduces Static Code-to-Cloud Entitlement SBOMs (E-SBOMs) and the Three-Plane Entitlement Triad (Plane A: Static Code AST Intent at commit SHA; Plane B: Granted Terraform/OpenTofu IAM Policy; Plane C: Runtime Cloud Audit Logs), aligned with our specification proposed to CNCF TAG Security and Compliance (`cncf/toc#1942`, `#1910`, `#1709`) and OpenSSF Gemara (`CNSC-ESBOM-01`–`05`). Using our open-source GitHub Marketplace Verified Action (`stackgenhq/cce-action@v1`) and public reference demo (`code-context-engine.github.io` / `Code-Context-Engine/esbom-reference-demo#1`), we show how deterministic `tree-sitter` AST parsing across Go, Python, Java, and JavaScript extracts exact `(provider, resource, operation)` call-site receipts in 15 seconds with zero cloud credentials, why SHA-256-pinned custom lenses and Gate 0 fixture verification prevent supply-chain tampering, and why automated GCP IAM and Azure RBAC role synthesis must fail closed on inferred permissions.

### Variant C — Enterprise Cloud Security & Copilot Governance Track (`#2 TechMentor & Cybersecurity Live 2027` at Microsoft HQ Redmond, closes Dec 14; `#8 AI & Copilot Summit 2027`, closes Dec 21)
- **CFP Links:** [sessionize.com/TMCLMSHQ27](https://sessionize.com/TMCLMSHQ27/) · [sessionize.com/ai-copilot-summit-01-02-juni-2027](https://sessionize.com/ai-copilot-summit-01-02-juni-2027)
- **Title:** *The AI Agent Wrote the Code, Least Privilege Is Still Your Job: Automated Cloud API Diffs and Entitlement SBOMs in GitHub Actions*
- **Abstract (Copy-Paste):**
  > AI coding assistants and autonomous repo agents have dropped the effort of wiring new AWS, Azure, and GCP SDK calls to near zero. Because multi-service cloud SDKs (`boto3`, `aws-sdk-go-v2`, `@azure/storage-blob`) are already installed in most enterprise repositories, an AI assistant can add privileged cloud API calls with zero diff in `requirements.txt` or `package.json`, passing mocked unit tests only to fail in staging with `403 AccessDenied`—where developers under delivery pressure frequently widen IAM/RBAC roles to wildcards (`*`).
  >
  > In this session, we demonstrate how to treat Cloud API entitlements like `git diff` on every pull request using deterministic `tree-sitter` AST analysis (`stackgenhq/cce-action@v1`). We walk through generating commit-pinned access requests (`cce-access-request/v1`) and cloud-neutral E-SBOMs (`esbom.json`), enforcing strict fail-closed Azure RBAC (`azure-rbac.json`) and GCP IAM (`gcp-iam.yaml`) role derivation, verifying organization SDK wrapper lenses with SHA-256 and Gate 0 regression tests, and reconciling Static E-SBOMs against granted Terraform/OpenTofu policies and runtime cloud audit logs.
