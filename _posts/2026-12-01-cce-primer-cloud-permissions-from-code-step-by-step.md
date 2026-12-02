---
layout: post
title: "From First Cloud Call to Least Privilege: An Interactive Step-by-Step Primer on CCE & E-SBOMs"
date: 2026-12-01 09:00:00 -0800
math: true
mermaid: true
description: "New to cloud IAM, Kubernetes RBAC, SBOMs, or supply-chain security? Open one collapsible card at a time to learn how Code Context Engine (CCE) turns application source code into cloud permission receipts, catches new SDK calls on pull requests, protects cold disaster-recovery paths, and generates strict IAM/RBAC roles."
image: /assets/images/diagrams/go-agents/static-code-to-cloud-esbom-architecture.svg
tags: [security, iam, kubernetes, sbom, cce, github-actions, devsecops, beginner-guide, platform-engineering]
permalink: /blog/cce-primer-cloud-permissions-from-code-step-by-step/
faqs:
  - question: "Do I need cloud credentials, an AWS/GCP/Azure account, or an LLM API key to run CCE?"
    answer: "No. CCE runs 100% locally on your laptop or GitHub Actions runner using tree-sitter syntax parsing. It never executes your code, never connects to your cloud account, and never sends your source files to an external LLM."
  - question: "What is the difference between a regular Package SBOM (SPDX / CycloneDX) and an Entitlement SBOM (E-SBOM)?"
    answer: "A Package SBOM lists which libraries are installed (for example, boto3==1.35.0 in requirements.txt). An Entitlement SBOM (E-SBOM) lists which cloud API operations your code actually calls inside those libraries (for example, s3.get_object at payments.py:27 or secretsmanager.get_secret_value at payments.py:49)."
  - question: "Why can't CCE just generate a 100% finished production IAM policy automatically?"
    answer: "Because static source code only shows the actions your code calls (like s3:GetObject), whereas production IAM policies also need the specific target resource ARNs (like arn:aws:s3:::prod-orders-bucket/*) that usually come from runtime environment variables or Terraform. CCE gives you the exact actions and file:line receipts; you scope the target resources."
  - question: "Why shouldn't I just use 30 days of AWS CloudTrail logs to delete unused IAM permissions?"
    answer: "CloudTrail only shows what ran recently. If you have a disaster-recovery or regional-failover function in your code that hasn't been triggered in the last 30 days, a CloudTrail-only tool will tell you to delete its permissions—causing your failover code to crash with AccessDenied during a real outage. Comparing CloudTrail against CCE's source-code inventory (cce reconcile) protects those cold failover paths."
---

If you are new to cloud security, Identity and Access Management (IAM), Kubernetes Role-Based Access Control (RBAC), or software supply-chain jargon, reading security documentation can feel like walking into the middle of an acronym storm: *AST, SBOM, SPDX, CycloneDX, CIEM, SLSA, in-toto, OPA, Kyverno, Gemara, PoLP*.

This primer strips away the buzzwords and takes **one concept at a time**. Every step below is a **collapsible card**: read the plain-English intuition first, expand the step when you are ready, and open the optional *"Try it yourself / See the JSON"* drawer inside each step only when you want to see the command-line details.

> **Looking for the deep-dive specifications?**
> - **Practitioner Engineering Post:** [Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Closing the Cloud Privilege Gap That Package SBOMs Miss](/blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/)
> - **Formal CNCF Whitepaper Specification:** [Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Cloud Native Whitepaper Specification](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/)
> - **Live Reference Repository & PR #1 Demo:** [`Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo) · [Live Pull Request #1 Diff](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)

---

## The 60-Second Mental Model: The Hotel Keyring vs. The Rooms You Actually Open

Imagine your application is checking into a 500-room hotel (Amazon Web Services, Google Cloud, Microsoft Azure, or Kubernetes):

1. **Your dependency file (`requirements.txt`, `go.mod`, `package.json`, `pom.xml`)** says your app brought a giant master keyring into the building—like Python's `boto3`, Go's `aws-sdk-go-v2`, or Kubernetes' `client-go`.
2. **A traditional Package SBOM (Dependabot, Syft, Trivy)** checks your backpack at the front door and writes down: *"This app is carrying the `boto3` keyring."* It has **no idea** whether your code only opens Room 101 (reading one S3 storage bucket) or secretly tries to unlock the hotel vault (reading production secrets or assuming an admin role).
3. **[Code Context Engine (`cce`)](https://appcd-dev.github.io/cce/)** reads the grammar of your source code in a few seconds—without running the app—and prints a **Door-by-Door Receipt (`scan.json` / `esbom.json`)** of every cloud room your code actually touches, down to the exact `file:line`.

---

## Explain It Like I'm 5 (ELI5): The 6 Primitives of CCE, `CNSC-ESBOM` & `go-gemara`

Before opening the 7 step-by-step cards below, here is the entire architecture explained as if your app is a **LEGO spaceship** that presses buttons in the cloud:

| Primitive in `cce` (`v0.0.59`) | ELI5 Analogy (The LEGO Spaceship) | What It Actually Is for an Engineer |
|---|---|---|
| **1. `scan.json` & `esbom.json` (`esbom-v1`)** | **The Shopping List of Buttons:** A list of every cloud and Kubernetes button your LEGO spaceship is wired to press, plus which page of the instruction booklet (`file:line`) wired that button. | Self-contained AST call-site inventory where every row carries `(provider, resource, operation)`, `canonical_permission`, `mapping_source` (`catalog_mapped`, `custom_lens`, or `sdk_inferred`), `commit`, and `lens_file_sha256`. |
| **2. Custom Lens (`.cce/lens.yaml`) + `--mapper-sha256` + Gate 0 (`cce lens verify`)** | **The Nickname Dictionary with a Tamper-Evident Lock:** If your team uses homemade nicknames for buttons (like `PlatformVault.fetch()`), the lens translates those nicknames into real cloud buttons, locked with a fingerprint so nobody can swap the dictionary. | Declarative YAML rules mapping internal SDK wrappers, verified by a 64-character `SHA-256` hash (`--mapper-sha256`) and regression-tested against a golden fixture folder (**Gate 0** / `cce lens verify`). |
| **3. Strict Role Exports (`aws-iam.json`, `gcp-iam.yaml`, `azure-rbac.json`, `k8s-rbac.yaml`)** | **The "Never-Guess" Hall Pass Maker:** When printing a real hall pass for AWS, GCP, Azure, or Kubernetes, if the helper isn't 100% sure what a button does (`sdk_inferred`), it refuses to guess on the hall pass. | Fail-closed policy derivation (`cce policy export` without `--allow-inferred`): keeps heuristic `sdk_inferred` calls in `esbom.json` for human review, but aborts role generation if any permission lacks an exact catalog match. |
| **4. Three-Plane Reconciliation (`cce reconcile`)** | **Comparing the Instruction Booklet (Plane A), the Hall Pass (Plane B), and the Security Camera Tape (Plane C):** Don't take away the emergency escape-pod button just because nobody pressed it this month! | Intersects **Plane A (Code AST)**, **Plane B (Granted IAM/RBAC)**, and **Plane C (Runtime CloudTrail)** so you delete truly dead permissions ($$\text{Plane B} \setminus \text{Plane A}$$) while preserving cold disaster-recovery failover functions ($$\text{Plane A} \setminus \text{Plane C}$$). |
| **5. `esbom.intoto.json` (`in-toto` Statement v1) & SLSA Provenance** | **The Tamper-Proof Wax Seal:** A signed envelope proving which exact spaceship blueprint (`git commit`) and which verified `cce` binary produced the shopping list. | Wraps `esbom.json` into a standard `https://in-toto.io/Statement/v1` envelope (`predicateType: https://code-context-engine.github.io/attestations/esbom/v1`) and verifies the `cce` binary via SHA-256 + `gh attestation verify`. |
| **6. `CNSC-ESBOM` + OpenSSF Gemara (`go-gemara` Layer 4 `gemara-log.json`)** | **The Rulebook vs. The Automatically Graded Report Card:** Instead of making a teacher read the shopping list and grade 5 safety rules by hand, `cce` has the official Report Card Maker built inside it and prints a graded report card (`Passed` / `NeedsReview` / `Failed`) with the proof stapled to each grade. | **Gemara Layer 2/3 (`CNSC-ESBOM-01..05`)** is the YAML rule catalog; **Gemara Layer 4 (`gemara-log.json`)** is emitted natively by `cce` using [`github.com/gemaraproj/go-gemara v0.13.0`](https://github.com/gemaraproj/go-gemara) (`--format gemara-log`). |

```mermaid
flowchart TB
  subgraph BEFORE["WHAT WAS (Before cce v0.0.59: Shopping List Only)"]
    direction LR
    B_SRC["Source Repo<br/>(Go / Python / Java / JS)<br/>AWS, GCP, Azure SDKs only"] --> B_CCE["cce scan<br/>(tree-sitter AST)"]
    B_CCE --> B_SCAN["scan.json & esbom.json<br/>(Raw call-site list without per-row<br/>mapping_source or commit)"]
    B_SCAN --> B_POL["aws-iam.json<br/>gcp-iam.yaml<br/>azure-rbac.json"]
    B_DOC["5 Rules in Markdown<br/>(CNSC-ESBOM-01..05)"] -.->|"Human checks files by hand"| B_MANUAL["Manual Audit"]
  end

  subgraph AFTER["WHAT IS NOW (cce v0.0.59 / cce-action v0.6.0: Self-Contained E-SBOM + K8s RBAC + go-gemara Report Card)"]
    direction LR
    A_SRC["Source Repo<br/>(Go / Python / Java / JS)<br/>AWS, GCP, Azure + Kubernetes APIs<br/>(client-go, controller-runtime, py/java/js)"] --> A_CCE["cce v0.0.59<br/>(SHA-256 + SLSA-Verified Binary)"]
    A_CCE --> A_ESBOM["Self-Contained scan.json & esbom.json<br/>+ esbom.intoto.json (in-toto Statement v1)<br/>(Per-row mapping_source, commit, lens_file_sha256)"]
    A_ESBOM --> A_ROLES["Strict Fail-Closed Roles:<br/>- aws-iam.json<br/>- gcp-iam.yaml<br/>- azure-rbac.json<br/>- k8s-rbac.yaml (K8s Role)"]
    A_ESBOM --> A_REC["Native CLI: cce reconcile<br/>(--esbom Plane A --granted Plane B --runtime Plane C)"]
    A_ESBOM --> A_GEM["pkg/policyexport/gemara<br/>(github.com/gemaraproj/go-gemara v0.13.0)"]
    A_REC --> A_GEM
    A_GEM --> A_LOG["gemara-log.json<br/>Official OpenSSF Gemara Layer 4<br/>gogemara.EvaluationLog Report Card<br/>(CNSC-ESBOM-01.1 .. 05.1)"]
  end
```

<div class="primer-controls">
  <button type="button" class="primer-btn" onclick="document.querySelectorAll('details.primer-step').forEach(d => d.open = true)">Expand All 7 Steps</button>
  <button type="button" class="primer-btn" onclick="document.querySelectorAll('details.primer-step').forEach((d, i) => d.open = (i === 0))">Reset (Step 1 Only)</button>
  <button type="button" class="primer-btn" onclick="document.querySelectorAll('details.primer-step').forEach(d => d.open = false)">Collapse All</button>
</div>

---

<details class="primer-step" open markdown="1">
<summary><span class="primer-badge">Step 1 of 7</span> The Everyday Problem: Why "It Works on My Laptop" Crashes with <code>AccessDenied</code> in Staging</summary>
<div class="primer-step__body" markdown="1">

### What happens in real life

Suppose your service already uses Amazon S3 to store invoices, so `boto3` is already listed in `requirements.txt`.

On Tuesday morning, a developer adds 4 lines of Python to fetch an API key from **AWS Secrets Manager**:

```python
# src/payments_service.py (Line 48)
sm_client = boto3.client("secretsmanager")
secret = sm_client.get_secret_value(SecretId="prod/stripe/api-key")
```

Look at what your normal CI pipeline sees on that Pull Request:
- **Did `requirements.txt` change?** **No** (`0` lines changed, because `boto3` covers 300+ AWS services in one package).
- **Did Dependabot or your Package SBOM scanner flag anything?** **No** (the package list is identical).
- **Did unit tests pass?** **Yes** (unit tests mock `boto3` so they don't hit real AWS).

Everyone approves the PR and merges it. Friday afternoon at 4:45 PM, the service deploys to staging and immediately crashes:

```text
botocore.exceptions.ClientError: An error occurred (AccessDeniedException) when calling
the GetSecretValue operation: User is not authorized to perform: secretsmanager:GetSecretValue
```

Because the application team didn't know the PR added a new cloud permission requirement—and the platform/IAM team wasn't looped in—someone under deadline pressure grants `secretsmanager:*` (wildcard access to *every* secret) just to get the release out. That is how **over-privileged cloud roles** are born.

<details class="primer-substep" markdown="1">
<summary>Why is this called the "Package SBOM Blind Spot"?</summary>

An **SBOM** (*Software Bill of Materials*) is an ingredient list of software packages. Because cloud SDKs (`boto3`, `aws-sdk-go-v2`, `@google-cloud/*`, `@azure/*`, `k8s.io/client-go`) bundle hundreds of cloud actions inside a single already-installed dependency, **99% of day-to-day cloud permission changes happen without adding a new package**.

To catch permission changes before deployment, you have to inspect **source-code API calls**, not just package manifests.
</details>

</div>
</details>

<details class="primer-step" markdown="1">
<summary><span class="primer-badge">Step 2 of 7</span> How CCE Reads Code Without Running It (Tree-Sitter ASTs &amp; Call-Site Receipts)</summary>
<div class="primer-step__body" markdown="1">

### Why not just `grep` or ask an LLM?

- **`grep` is too noisy:** Searching for `.get(` matches dictionaries, HTTP libraries, and local helper functions.
- **LLMs guess and cost money:** Sending a 100,000-line repository to an LLM on every commit is slow, non-deterministic (it might give different answers on two runs), and uploads proprietary code to an external API.

### What CCE does instead

CCE uses **[tree-sitter](https://tree-sitter.github.io/tree-sitter/)**—the same ultra-fast syntax parser used inside code editors like Neovim, Helix, and Zed—to build an **Abstract Syntax Tree (AST)** of your Go, Python, Java, or JavaScript files in milliseconds.

It follows three deterministic steps locally on your machine:
1. **Track imports:** It sees `import boto3` or `import "k8s.io/client-go/kubernetes"`.
2. **Track client variables:** It sees `s3_client = boto3.client("s3")` or `cs, _ := kubernetes.NewForConfig(cfg)` and remembers what cloud service that variable points to.
3. **Emit a Call-Site Receipt (`scan.json`):** When your code calls `s3_client.get_object(...)` or `cs.CoreV1().Secrets(ns).Get(...)`, CCE emits a normalized `(provider, resource, operation)` tuple with the exact `file` and `line`.

<details class="primer-substep" markdown="1">
<summary>Try the 10-second command &amp; inspect a real <code>scan.json</code> receipt</summary>

Install `cce` on macOS or Linux via Homebrew and scan any repository:

```bash
brew tap stackgenhq/homebrew-stackgen
brew install stackgenhq/homebrew-stackgen/cce

# Scan your project (auto-detects Go, Python, Java, or JavaScript)
cce --folder . --language AUTO --filter cloud --format json --output scan.json
```

Here is what one row inside `scan.json` looks like (from `Code-Context-Engine/esbom-reference-demo`):

```json
{
  "provider": "AWS",
  "resource": "s3",
  "operation": "get_object",
  "mapping_source": "catalog_mapped",
  "commit": "87f0bad88517c1ef759207d98d51f69c8ce0929c",
  "file": "payments_service.py",
  "line": 27,
  "column": 11,
  "method": "boto3.client(\"s3\").get_object",
  "signature": "s3_client.get_object(Bucket=bucket, Key=key)",
  "parent_function": "load_settlement_batch"
}
```

Every field has a plain-English purpose:
- **`provider` / `resource` / `operation`:** The normalized cloud capability (`AWS` → `s3` → `get_object`).
- **`file` / `line` / `parent_function`:** The exact line of code (`payments_service.py:27` inside `load_settlement_batch`) so a reviewer can click straight to it.
- **`mapping_source`:** How the scanner knows what permission this maps to (`catalog_mapped` = verified in the permission catalog; `custom_lens` = mapped by a team YAML rule; `sdk_inferred` = heuristic match that needs human review).
</details>

<details class="primer-substep" markdown="1">
<summary>Building Your Own Static Cloud Entitlement Scanner From Scratch (The 3-Pass Algorithm)</summary>

If you want to build a static Code-to-Cloud Entitlement extractor from scratch in Go, Python, or Rust, the core engine takes ~150 lines of code around [tree-sitter](https://tree-sitter.github.io/tree-sitter/):

1. **Pass 1 — Build an Import Map (`alias -> full_package`):**
   Walk all `import_declaration` / `import_statement` AST nodes. Record `s3 -> "github.com/aws/aws-sdk-go-v2/service/s3"` or `client -> "kubernetes.client"`.
2. **Pass 2 — Build a Variable & Field Symbol Table (`var_name -> (type_or_factory, service_arg)`):**
   Walk variable assignments and struct fields. When you see `s3_client = boto3.client("s3")`, record `s3_client -> ("boto3.client", "s3")`. When you see `cs, _ := kubernetes.NewForConfig(cfg)`, record `cs -> ("k8s.io/client-go/kubernetes.NewForConfig", "")`.
3. **Pass 3 — Resolve Call Sites & Match Declarative YAML Rules:**
   Walk every `call_expression` node. Rewrite the receiver using Pass 1 and Pass 2 (`s3_client.get_object(...)` becomes `boto3.client("s3").get_object`), then match against declarative regex rules (`^boto3\.client\(['"](?P<resource>[a-z0-9]+)['"]\)\.(?P<operation>[a-z0-9_]+)$`) to emit `(provider, resource, operation, file, line)`.
</details>

</div>
</details>

<details class="primer-step" markdown="1">
<summary><span class="primer-badge">Step 3 of 7</span> Catching New Cloud Calls on a Pull Request (<code>git diff</code> for Cloud APIs)</summary>
<div class="primer-step__body" markdown="1">

### Turn every Pull Request into an automatic Cloud API review

Once you can scan a repo in 10 seconds, you can scan the **base branch (`main`)** and the **pull request branch (`HEAD`)** and diff them with `cce diff`:

```bash
cce diff main-scan.json pr-scan.json --fail-new
```

Or drop the ready-made GitHub Action ([`stackgenhq/cce-action/.github/workflows/pr-review.yml@v1`](https://github.com/marketplace/actions/stackgen-cce-scan)) into `.github/workflows/cloud-api-pr-review.yml`.

When a pull request adds `secretsmanager.get_secret_value()` and `sts.assume_role()` (even with **zero changes** to `requirements.txt`), the action posts a sticky comment right on the PR in ~15 seconds:

```markdown
## Cloud API surface changed: +4 / −0

| Change | Operation                           | Evidence                 |
|--------|-------------------------------------|--------------------------|
| Added  | AWS/secretsmanager/                 | payments_service.py:48   |
| Added  | AWS/secretsmanager/get_secret_value | payments_service.py:49   |
| Added  | AWS/sts/                            | payments_service.py:55   |
| Added  | AWS/sts/assume_role                 | payments_service.py:56   |
```

Now the developer and the security/platform reviewer see the exact new cloud dependencies *before* merging—so the Terraform IAM role is updated in the same sprint instead of breaking staging on Friday.

<details class="primer-substep" markdown="1">
<summary>Copy-paste the 15-line GitHub Action workflow</summary>

Create `.github/workflows/cloud-api-pr-review.yml`:

{% raw %}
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
      filter: cloud
      fail-new: false # set true to block PRs that add unreviewed cloud calls
```
{% endraw %}

See this running live on **[`Code-Context-Engine/esbom-reference-demo#1`](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)**.
</details>

</div>
</details>

<details class="primer-step" markdown="1">
<summary><span class="primer-badge">Step 4 of 7</span> Turning Code Receipts into Safe IAM &amp; Kubernetes RBAC Drafts (And Why Strict Mode Never Guesses)</summary>
<div class="primer-step__body" markdown="1">

### Two different jobs: Evidence Inventory vs. Role Generation

Newcomers often ask: *"If CCE sees a cloud call in my code, can it write my AWS IAM policy, GCP Role, Azure RBAC Role, or Kubernetes `Role` YAML for me?"*

Yes—with one crucial safety rule that separates **inventory** from **authorization**:

1. **In the Evidence Inventory (`scan.json` and `esbom.json`), you want everything:** Even if your code calls a brand-new or obscure SDK method that isn't in CCE's verified catalog yet, CCE still records it as `"mapping_source": "sdk_inferred"` so a human reviewer knows the call exists.
2. **In a Generated IAM/RBAC Role (`gcp-iam.yaml`, `azure-rbac.json`, `k8s-rbac.yaml`), guessing is dangerous:** You never want an automated tool to guess a permission name and quietly grant the wrong access, or silently omit an unmapped call and break production. Therefore, `cce policy export` runs in **strict catalog mode** by default (no `--allow-inferred`): it only emits catalog-verified permissions, and for Kubernetes RBAC (`--format k8s-rbac`) it aborts if any unverified `sdk_inferred` operation is present.

### What CCE still leaves to humans (Honest Boundaries)

Static code analysis can tell you that your code calls `s3:GetObject` or Kubernetes `secrets:get`. It **cannot** always know which specific S3 bucket ARN (`arn:aws:s3:::prod-payments/*`) or Kubernetes namespace your app will target at runtime, because bucket names and namespaces are usually passed in via environment variables.
- **CCE's job:** Give you the exact candidate *actions/verbs* and `file:line` evidence.
- **Your job:** Scope the target *resource ARNs / namespaces* in Terraform or Helm.

<details class="primer-substep" markdown="1">
<summary>See how one command exports AWS IAM, GCP IAM, Azure RBAC, or Kubernetes RBAC across Go, Python, Java &amp; JS</summary>

```bash
# Export cloud-neutral E-SBOM (esbom-v1)
cce policy export scan.json --format esbom -o esbom.json

# Export starter AWS IAM policy JSON
cce policy export scan.json --format aws-iam --provider AWS -o aws-iam.json

# Export strict GCP custom role YAML or Azure RBAC role JSON
cce policy export scan.json --format gcp-iam --provider GCP -o gcp-iam.yaml
cce policy export scan.json --format azure-rbac --provider AZURE -o azure-rbac.json

# Export strict Kubernetes rbac.authorization.k8s.io/v1 Role YAML
cce policy export scan.json --format k8s-rbac --provider KUBERNETES -o k8s-rbac.yaml
```

For example, when CCE scans Kubernetes client code in **Go** (`client-go` or `controller-runtime`), **Python** (`kubernetes.client`), **Java** (`CoreV1Api` / Fabric8), or **JavaScript** (`@kubernetes/client-node`), `--format k8s-rbac` emits a ready-to-review Kubernetes `Role`:

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: cce-exported-role
  namespace: default
rules:
  - apiGroups: [""]
    resources: ["configmaps"]
    verbs: ["create"]
  - apiGroups: [""]
    resources: ["pods"]
    verbs: ["list"]
  - apiGroups: [""]
    resources: ["secrets"]
    verbs: ["get"]
  - apiGroups: ["apps"]
    resources: ["deployments"]
    verbs: ["list", "patch"]
```
</details>

</div>
</details>

<details class="primer-step" markdown="1">
<summary><span class="primer-badge">Step 5 of 7</span> Teaching CCE Your Company's Internal Wrappers (Custom YAML Lenses &amp; Gate 0)</summary>
<div class="primer-step__body" markdown="1">

### What if our developers don't call `boto3` directly?

In many companies, an internal Platform Engineering team writes a wrapper library—like `acme_platform.vault.read_secret()` or a legacy HTTP wrapper—so product developers don't call raw cloud SDKs directly.

Out of the box, no scanner knows what `acme_platform.vault` is. In CCE, you don't have to fork or recompile the binary: you drop a 10-line YAML file called a **Lens** into your repo (e.g., `.cce/platform-lens.yaml`).

### Two safety rails for Custom Lenses

Because a custom lens controls which calls appear in your security reports, CCE treats the lens itself as security-critical code:
1. **SHA-256 Content Pinning (`--mapper-sha256`):** CCE hashes the exact bytes of your lens file and stamps `"lens_file_sha256": "ffe3e900..."` onto every row in `scan.json` and `esbom.json`. If someone tampers with a remote lens URL, CCE refuses to run before evaluating a single rule.
2. **Gate 0 Regression Testing (`cce lens verify`):** Before updating a company-wide lens, `cce lens verify` runs both the old lens and the new candidate lens against a small test folder and fails if `regressed_count > 0` (ensuring a regex edit never accidentally blinds a previously working rule).

<details class="primer-substep" markdown="1">
<summary>See a 10-line Custom Lens YAML &amp; how to run it</summary>

```yaml
# .cce/platform-lens.yaml
definition:
  language:
    python:
      - name: "Legacy synchronous requests call"
        prefix: "requests."
        rule: '^requests\.(?P<operation>get|post|put|delete)$'
        provider: TECH_DEBT
```

Run CCE with your pinned lens:

```bash
LENS_SHA="$(shasum -a 256 .cce/platform-lens.yaml | awk '{print $1}')"
cce --folder src --language PYTHON --filter all \
  --mapper-file .cce/platform-lens.yaml \
  --mapper-sha256 "$LENS_SHA" \
  --format json --output scan.json
```

Rows matched by your lens are automatically tagged with `"mapping_source": "custom_lens"` and `"lens_file_sha256": "..."`.
</details>

</div>
</details>

<details class="primer-step" markdown="1">
<summary><span class="primer-badge">Step 6 of 7</span> The Three-Plane Safety Check: Pruning Dead Permissions Without Breaking Failover (<code>cce reconcile</code>)</summary>
<div class="primer-step__body" markdown="1">

### Why runtime-only IAM cleanup causes outages

Suppose your team wants to clean up an old IAM role. A popular approach is to look at **30 days of AWS CloudTrail runtime logs** and delete every permission that wasn't used in the last month.

**Here is the trap:** What if your code has a function called `verify_failover_buckets()` (`s3:ListAllMyBuckets`) that only runs during a regional disaster-recovery failover once a year?
- In a normal 30-day CloudTrail window, `s3:ListAllMyBuckets` has **0 runtime calls**.
- If you delete it based on CloudTrail alone, your disaster-recovery failover will crash with `AccessDenied` during the next real outage!

### Reconciling the Three Planes (`--esbom`, `--granted`, `--runtime`)

CCE includes a first-class subcommand—`cce reconcile`—that compares all three sources of truth at once:
- **`--esbom` (Plane A — What your code can call):** The Static E-SBOM extracted from your source code AST.
- **`--granted` (Plane B — What your IAM/RBAC policy allows):** The permissions granted in your Terraform/IAM JSON or Kubernetes `Role`.
- **`--runtime` (Plane C — What actually ran in production):** The actions observed in 30 days of CloudTrail or audit logs.

| Comparison | Set Formula | Plain-English Meaning & What To Do |
|---|---|---|
| **1. Dead Privilege** | $$\text{Granted} \setminus \text{Code}$$ (`B \ A`) | Granted in IAM, **and zero lines of code in your repo can call it**. **Safe to delete from IAM!** |
| **2. Cold / Failover Code** | $$\text{Code} \setminus \text{Runtime}$$ (`A \ C`) | Cold in CloudTrail this month, **but still wired to a function in your source code** (e.g., `verify_failover_buckets`). **Do NOT blindly delete!** |
| **3. Anomalous Runtime Call** | $$\text{Runtime} \setminus \text{Code}$$ (`C \ A`) | Fired in production, **but absent from your Static E-SBOM**. Either an unmapped dynamic wrapper (add a lens) or stolen credentials! |

<details class="primer-substep" markdown="1">
<summary>Run <code>cce reconcile</code> and inspect the Three-Plane Verdict JSON</summary>

```bash
cce reconcile \
  --esbom examples/sample-outputs/esbom.json \
  --granted iac/granted-iam-policy.json \
  --runtime telemetry/cloudtrail-window.json \
  -o three-plane-verdict.json
```

Output (`three-plane-verdict.json`):

```json
{
  "schema": "cncf-three-plane-entitlement-triad/v1",
  "plane_a_static_esbom_actions": [
    "s3:GetObject",
    "s3:ListAllMyBuckets",
    "s3:PutObject"
  ],
  "plane_b_granted_iam_actions": [
    "iam:PassRole",
    "s3:DeleteBucket",
    "s3:GetObject",
    "s3:ListAllMyBuckets",
    "s3:PutObject"
  ],
  "plane_c_runtime_observed_actions": [
    "s3:GetObject",
    "s3:PutObject",
    "sts:GetCallerIdentity"
  ],
  "diffs": {
    "over_privileged_iam_drift_B_minus_A": [
      "iam:PassRole",
      "s3:DeleteBucket"
    ],
    "dormant_or_failover_code_paths_A_minus_C": [
      "s3:ListAllMyBuckets"
    ],
    "unmapped_or_anomalous_runtime_calls_C_minus_A": [
      "sts:GetCallerIdentity"
    ]
  }
}
```

In one glance, even a first-time security engineer can see:
- `iam:PassRole` and `s3:DeleteBucket` are **dead privilege** (not in code at all → remove from IAM).
- `s3:ListAllMyBuckets` is a **cold failover path** (in code, cold at runtime → keep!).
- `sts:GetCallerIdentity` ran at runtime without appearing in the AST → investigate.
</details>

</div>
</details>

<details class="primer-step" markdown="1">
<summary><span class="primer-badge">Step 7 of 7</span> Proving It to Policy Engines &amp; Auditors (Self-Contained <code>esbom.json</code>, OPA/Kyverno, SLSA &amp; OpenSSF Gemara)</summary>
<div class="primer-step__body" markdown="1">

### Putting it on autopilot in CI/CD

Once you understand Steps 1 through 6, you don't have to run them by hand. In `cce >= 0.0.59` and `stackgenhq/cce-action@v1`, everything is packaged so policy engines and compliance tools can verify your builds automatically:

1. **Self-Contained `esbom.json` for OPA and Kyverno:**
   Every row in `esbom.json` carries `canonical_permission`, `mapping_source`, `commit`, and `lens_file_sha256` directly. An **Open Policy Agent (OPA)** or **Kyverno** admission policy can inspect `esbom.json` by itself and block a deployment if:
   - The granted IAM role contains a permission absent from `esbom.json` ($$\text{Granted} \setminus \text{Code} \neq \emptyset$$), or
   - An unreviewed `sdk_inferred` row is present.
2. **MITM-Proof Binary Installation (SHA-256 + SLSA Build Provenance):**
   When `stackgenhq/cce-action@v1` installs `cce` (`v0.0.59`) on a Linux or macOS runner, it doesn't pull a mutable Docker tag. It downloads the static release tarball over TLS 1.2+, checks its **SHA-256 digest** against an in-repo pinned manifest (`scripts/cce-checksums.txt`) *before* extracting `tar -xzf`, and verifies its **SLSA build-provenance attestation** (`gh attestation verify --repo appcd-dev/cce`).
3. **OpenSSF Gemara Layer 4 Compliance Report Cards (`--format gemara-log`):**
   If you have ever wondered what **"OpenSSF Gemara"** actually means for a working software engineer, think of it as the difference between a **Shopping List** and a **Graded Report Card**:
   - **`scan.json` and `esbom.json` are the Shopping List:** They list every Cloud and Kubernetes API call your code can make (`s3:GetObject`, `secretsmanager:GetSecretValue`, `KUBERNETES/secrets/get`) along with the exact `file:line` where it happens.
   - **Gemara Layer 2/3 (`gemara-cnsc-esbom-controls.yaml`) is the Rulebook:** Five plain-English engineering rules every cloud repository should follow (`CNSC-ESBOM-01` through `05`).
   - **Gemara Layer 4 (`gemara-log.json`) is the Graded Report Card:** Before `cce v0.0.59`, a human engineer or auditor had to inspect `scan.json`, `lens.yaml`, the policy exporter flags, and `three-plane-verdict.json` by hand to check if all five rules passed. Now, `cce` compiles the official **[OpenSSF Gemara Go SDK (`github.com/gemaraproj/go-gemara v0.13.0`)](https://github.com/gemaraproj/go-gemara)** directly into the CLI (`pkg/policyexport/gemara/emitter.go`). When you run `cce policy export scan.json --format gemara-log -o gemara-log.json` (or `cce reconcile ... --format gemara-log`), `cce` automatically grades all five controls (`Passed`, `NeedsReview`, or `Failed`) and attaches the exact machine-readable proof to every grade:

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

| Rule ID on the Report Card | Plain-English Question `cce` Grades Automatically | How `cce` Grades It (`Passed` / `NeedsReview` / `Failed`) |
|---|---|---|
| **`CNSC-ESBOM-01.1`** | *Did we actually scan the code's syntax tree for Cloud & K8s API calls?* | **`Passed`** when `FilesScanned > 0` or entitlements are found; attaches counts of `catalog_mapped`, `custom_lens`, and `sdk_inferred` rows. |
| **`CNSC-ESBOM-02.1`** | *If we used a custom wrapper lens, was it locked by a 64-char SHA-256 hash?* | **`Passed`** if built-in rules were used or `lens_file_sha256` is a valid 64-char SHA-256 digest; **`Failed`** if custom lens rows exist without a valid SHA-256 pin. |
| **`CNSC-ESBOM-03.1`** | *Did our custom lens rules pass Gate 0 without breaking old rules?* | **`Passed`** when deterministic lens verification reports `regressed_count == 0`. |
| **`CNSC-ESBOM-04.1`** | *Did we block guessed (`sdk_inferred`) permissions from leaking into generated IAM / K8s RBAC roles?* | **`Passed`** when strict fail-closed role derivation is active (`AllowInferred == false`); **`Failed`** if `--allow-inferred` was turned on. |
| **`CNSC-ESBOM-05.1`** | *Does our granted IAM policy match our code and runtime logs without deleting cold failover paths?* | **`Passed`** when $$\text{Granted} \setminus \text{Code} = \emptyset$$ and $$\text{Runtime} \setminus \text{Code} = \emptyset$$; **`NeedsReview`** if over-privileged dead permissions or unmapped runtime calls are detected. |

<details class="primer-substep" markdown="1">
<summary>See <code>CNSC-ESBOM</code> + <code>go-gemara</code> in action inside <code>github.com/Code-Context-Engine</code></summary>

You can inspect all five `CNSC-ESBOM` controls running live in GitHub Actions inside the **[`Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo)** repository:

| Live Artifact in `github.com/Code-Context-Engine` | Direct Link | What It Shows |
|---|---|---|
| **1. Layer 2/3 Rulebook (`CNSC-ESBOM` Catalog YAML)** | [`cncf-working-docs/gemara-cnsc-esbom-controls.yaml`](https://github.com/Code-Context-Engine/esbom-reference-demo/blob/main/cncf-working-docs/gemara-cnsc-esbom-controls.yaml) | Defines the 4 threats (`THREAT-ESBOM-01..04`) and 5 control objectives (`CNSC-ESBOM-01..05`). |
| **2. CI Workflow Running `go-gemara` Evaluation** | [`.github/workflows/esbom-pipeline.yml`](https://github.com/Code-Context-Engine/esbom-reference-demo/blob/main/.github/workflows/esbom-pipeline.yml) | Runs `stackgenhq/cce-action@v1` + `cce policy export --format gemara-log` and verifies `.evaluations | length == 5`. |
| **3. Live Green GitHub Actions Run (`11s`)** | [`actions/runs/46733235650`](https://github.com/Code-Context-Engine/esbom-reference-demo/actions/runs/46733235650) | Automated CI execution producing `esbom.json`, `k8s-rbac.yaml`, `three-plane-verdict.json`, and `gemara-log.json`. |
| **4. Layer 4 Report Card #1 (Python App + Pinned Lens)** | [`examples/sample-outputs/gemara-log.json`](https://github.com/Code-Context-Engine/esbom-reference-demo/blob/main/examples/sample-outputs/gemara-log.json) | `go-gemara` `EvaluationLog` grading `src/payments_service.py` + `.cce/platform-lens.yaml`. |
| **5. Layer 4 Report Card #2 (Polyglot Go/Py/Java/JS + K8s RBAC)** | [`examples/polyglot-matrix/gemara-log.json`](https://github.com/Code-Context-Engine/esbom-reference-demo/blob/main/examples/polyglot-matrix/gemara-log.json) | `go-gemara` `EvaluationLog` grading the 16-file polyglot multi-cloud and Kubernetes matrix. |

Generate a Gemara Layer 4 evaluation log locally from any scan report:

```bash
cce policy export scan.json --format gemara-log -o gemara-log.json
```

Here is the real `gemara-log.json` emitted by `cce` for [`examples/sample-outputs/gemara-log.json`](https://github.com/Code-Context-Engine/esbom-reference-demo/blob/main/examples/sample-outputs/gemara-log.json):

```json
{
  "metadata": {
    "id": "cnsc-esbom-evaluation",
    "type": "EvaluationLog",
    "gemara-version": "v1.5.0",
    "description": "Static Code-to-Cloud Entitlement SBOM (E-SBOM) automated Layer 4 evaluation log",
    "author": {
      "id": "cce",
      "name": "cce",
      "type": "Software",
      "version": "0.0.59",
      "uri": "https://github.com/appcd-dev/cce"
    },
    "mapping-references": [
      {
        "id": "CNSC-ESBOM",
        "title": "Static Code-to-Cloud Entitlement SBOM (E-SBOM) Controls",
        "version": "v1.0.0"
      }
    ]
  },
  "result": "Passed",
  "evaluations": [
    {
      "name": "Pre-Merge Cloud API Call-Site Diffing",
      "result": "Passed",
      "message": "Extracted 7 AST call-site entitlement(s) across 1 scanned source file(s)",
      "control": { "reference-id": "CNSC-ESBOM", "entry-id": "CNSC-ESBOM-01" },
      "assessment-logs": [
        {
          "requirement": { "entry-id": "CNSC-ESBOM-01.1" },
          "result": "Passed",
          "steps": ["extract-ast-call-sites"],
          "confidence-level": "High"
        }
      ]
    },
    {
      "name": "Content-Addressed Custom Lens Pinning",
      "result": "Passed",
      "message": "Custom wrapper lens verified with SHA-256 digest ffe3e900c475e3a6f2211052a30da6041e882dd01eb1ed01415e8893220bd984",
      "control": { "reference-id": "CNSC-ESBOM", "entry-id": "CNSC-ESBOM-02" },
      "assessment-logs": [
        {
          "requirement": { "entry-id": "CNSC-ESBOM-02.1" },
          "result": "Passed",
          "steps": ["verify-lens-sha256"],
          "confidence-level": "High"
        }
      ]
    },
    {
      "name": "Deterministic Lens Regression Verification (Gate 0)",
      "result": "Passed",
      "message": "Deterministic lens rule set active with zero regressed operation mappings (regressed_count == 0)",
      "control": { "reference-id": "CNSC-ESBOM", "entry-id": "CNSC-ESBOM-03" },
      "assessment-logs": [
        {
          "requirement": { "entry-id": "CNSC-ESBOM-03.1" },
          "result": "Passed",
          "steps": ["verify-gate-0-regression"],
          "confidence-level": "High"
        }
      ]
    },
    {
      "name": "Fail-Closed Strict Role Derivation",
      "result": "Passed",
      "message": "Strict catalog role derivation enforced (allow_inferred=false; 3 catalog_mapped, 3 sdk_inferred quarantined)",
      "control": { "reference-id": "CNSC-ESBOM", "entry-id": "CNSC-ESBOM-04" },
      "assessment-logs": [
        {
          "requirement": { "entry-id": "CNSC-ESBOM-04.1" },
          "result": "Passed",
          "steps": ["verify-strict-role-derivation"],
          "confidence-level": "High"
        }
      ]
    },
    {
      "name": "Three-Plane Entitlement Reconciliation",
      "result": "Passed",
      "message": "Plane A Static E-SBOM (7 entitlement(s)) ready for Three-Plane (--esbom / --granted / --runtime) reconciliation",
      "control": { "reference-id": "CNSC-ESBOM", "entry-id": "CNSC-ESBOM-05" },
      "assessment-logs": [
        {
          "requirement": { "entry-id": "CNSC-ESBOM-05.1" },
          "result": "Passed",
          "steps": ["reconcile-three-planes"],
          "confidence-level": "High"
        }
      ]
    }
  ],
  "target": {
    "id": "87f0bad88517c1ef759207d98d51f69c8ce0929c",
    "name": "source-repository",
    "type": "Software",
    "version": "87f0bad88517c1ef759207d98d51f69c8ce0929c",
    "description": "ffe3e900c475e3a6f2211052a30da6041e882dd01eb1ed01415e8893220bd984"
  }
}
```

How to read that JSON in 15 seconds:
- **`metadata.mapping-references`:** Points back to the `CNSC-ESBOM` (`v1.0.0`) Layer 2/3 control catalog.
- **`result` (`"Passed"`):** The rolled-up overall grade calculated by `gogemara.UpdateAggregateResult(...)` across all five controls.
- **`evaluations[0..4]`:** The five individual control grades (`CNSC-ESBOM-01` through `CNSC-ESBOM-05`), each containing its `assessment-logs` (`CNSC-ESBOM-01.1` through `05.1`), the exact verification function executed (`extract-ast-call-sites`, `verify-lens-sha256`, `verify-gate-0-regression`, `verify-strict-role-derivation`, `reconcile-three-planes`), and `confidence-level: "High"`.
- **`target`:** Stamps the exact Git commit SHA (`87f0bad88...`) and custom lens SHA-256 (`ffe3e900...`) that were evaluated.
</details>

</div>
</details>

---

## First-Timer's Jargon Buster (Collapsible Glossary)

<details class="primer-step" markdown="1">
<summary><span class="primer-badge">Glossary</span> Click to expand plain-English definitions of every acronym on this page</summary>
<div class="primer-step__body" markdown="1">

| Term / Acronym | Plain-English Translation |
|---|---|
| **AST (Abstract Syntax Tree)** | The grammar tree a compiler or editor builds from your source code. CCE walks this tree (via `tree-sitter`) to find real SDK method calls without executing your code. |
| **PoLP (Principle of Least Privilege)** | Giving an application only the exact permissions it needs to do its job (e.g., `s3:GetObject` on one bucket) instead of a master key (`s3:*`). |
| **Package SBOM (SPDX / CycloneDX)** | An ingredient list of *packages* installed in your app (`boto3==1.35.0`). Great for CVE patching, blind to which cloud APIs your code calls inside an already-installed SDK. |
| **E-SBOM (Entitlement SBOM, `esbom-v1`)** | An ingredient list of *cloud and service API operations* (`("AWS", "s3", "get_object")`, `("KUBERNETES", "secrets", "get")`) statically referenced in your source code at a specific Git commit, with `file:line` receipts. |
| **Lens (`.cce/lens.yaml`)** | A short YAML rule file that teaches CCE how to map your company's internal wrapper libraries into `(provider, resource, operation)` tuples, pinned by SHA-256 (`--mapper-sha256`). |
| **Gate 0 (`cce lens verify`)** | A regression test for custom lenses that ensures editing a YAML rule never accidentally drops previously detected cloud calls. |
| **`catalog_mapped` vs. `sdk_inferred`** | `catalog_mapped` means the operation matched a reviewed entry in CCE's permission catalog. `sdk_inferred` means CCE saw an SDK call site heuristically; it is included in `scan.json` / `esbom.json` for human review, but quarantined/blocked from strict automated role generation. |
| **CIEM (Cloud Infrastructure Entitlement Management)** | Tools that analyze cloud permissions—usually by watching 30–90 days of runtime audit logs (like AWS CloudTrail). Useful, but dangerous if used without a Static E-SBOM because they delete cold disaster-recovery code paths. |
| **in-toto & SLSA Attestation** | A tamper-evident cryptographic signature envelope (`esbom.intoto.json`) proving *which* Git commit and *which* GitHub Actions workflow produced an artifact or binary. |
| **OpenSSF Gemara (`go-gemara`)** | An open-source standard (used by CNCF TAG Security & Compliance) that represents security controls (Layer 2/3) and automated tool evaluation logs (Layer 4, `--format gemara-log`) as machine-readable YAML/JSON. |

</div>
</details>

---

## Where to Go Next

1. **Run `cce quickstart .` on one of your own repositories** to get an interactive HTML report, Cloud API BOM, and SARIF file in 10 seconds.
2. **Click through [Live Pull Request #1 on `Code-Context-Engine/esbom-reference-demo`](https://github.com/Code-Context-Engine/esbom-reference-demo/pull/1)** to see a real sticky Cloud API diff where `requirements.txt` had zero changes.
3. **Read the deeper engineering & standards posts:**
   - [You Vibe-Coded the AWS Calls — Do You Know What IAM Permissions You Actually Need?](/2026/07/05/cce-cloud-entitlements.html)
   - [Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Closing the Cloud Privilege Gap That Package SBOMs Miss](/blog/static-code-to-cloud-entitlement-sbom-esbom-cncf-tag-security/)
   - [Static Code-to-Cloud Entitlement SBOMs (E-SBOMs): Cloud Native Whitepaper Specification](/blog/cncf-tag-security-whitepaper-draft-static-code-to-cloud-esbom/)
