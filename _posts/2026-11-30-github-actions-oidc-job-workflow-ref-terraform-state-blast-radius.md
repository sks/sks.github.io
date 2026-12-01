---
layout: post
title: "Why Branch-Pinned GitHub OIDC (refs/heads/main) Is Not Enough: job_workflow_ref Subject Claims and the ReadOnlyAccess Terraform State Trap"
date: 2026-11-30 09:00:00 -0800
mermaid: true
description: "Pinning an AWS IAM OIDC trust policy to sub = repo:org/repo:ref:refs/heads/main still trusts any rogue workflow file pushed to main. Combined with AWS ReadOnlyAccess granting s3:GetObject on every plaintext .tfstate file in the account, these two defaults turn a single CI token leak into full cloud compromise. Here is how to lock down GitHub OIDC with job_workflow_ref custom subject claims, Protected Environments, S3 state prefix Deny policies, OpenTofu state encryption, and AWS Organizations SCPs."
image: /assets/images/diagrams/go-agents/github-oidc-job-workflow-ref-tfstate-guardrails.svg
tags: [aws, iam, security, terraform, github-actions, oidc, platform-engineering, devsecops, kubernetes]
permalink: /blog/github-actions-oidc-job-workflow-ref-terraform-state-blast-radius/
faqs:
  - question: "Why is sub = repo:org/repo:ref:refs/heads/main insufficient in an AWS IAM GitHub OIDC trust policy?"
    answer: "By default, GitHub Actions sets the OIDC 'sub' claim for branch builds to 'repo:<org>/<repo>:ref:refs/heads/<branch>', omitting the workflow file path. Because AWS IAM trust policies can only match standard OIDC claims (aud and sub) on token.actions.githubusercontent.com, AWS STS cannot distinguish between your legitimate '.github/workflows/deploy.yml' and a rogue '.github/workflows/probe.yml' pushed to main by a compromised developer token. Customizing the organization's OIDC subject template to include 'job_workflow_ref' embeds the exact workflow file path directly into 'sub'."
  - question: "How do you include job_workflow_ref in the GitHub Actions OIDC sub claim?"
    answer: "Call the GitHub REST API endpoint 'PUT /orgs/{org}/actions/oidc/customization/sub' with '{\"include_claim_keys\": [\"repo\", \"context\", \"job_workflow_ref\"]}'. Once enabled, every OIDC token minted in your organization emits a 'sub' claim of the form 'repo:org/repo:ref:refs/heads/main:job_workflow_ref:org/repo/.github/workflows/deploy.yml@refs/heads/main' (or with 'environment:prod' as the context), allowing AWS IAM StringEquals conditions to pin the exact workflow file."
  - question: "Why is AWS's managed ReadOnlyAccess policy dangerous in accounts that store Terraform state in S3?"
    answer: "The AWS-managed policy 'arn:aws:iam::aws:policy/ReadOnlyAccess' grants 's3:GetObject' on Resource '*'. In any AWS account that hosts Terraform or OpenTofu remote state buckets, any role with ReadOnlyAccess can download every '.tfstate' file in the account — immediately exposing plaintext RDS master passwords, API keys, OAuth secrets, and webhook tokens stored inside Terraform resource attributes. Replace ReadOnlyAccess with 'SecurityAudit' (which omits S3 object reads) and add an explicit S3 Bucket Policy Deny on the state bucket."
  - question: "Why is granting iam:PutRolePolicy or iam:AttachRolePolicy to a CI/CD role equivalent to AdministratorAccess?"
    answer: "If an OIDC role has iam:PutRolePolicy or iam:AttachRolePolicy on itself (or on any role it can pass via iam:PassRole) without a mandatory Permissions Boundary condition, a single aws iam attach-role-policy call attaches AdministratorAccess in under one second. Never allow a CI role to mutate its own inline or attached policies, and enforce a mandatory Permissions Boundary via an AWS Organizations Service Control Policy (SCP)."
  - question: "How do you prevent a shared GitHub OIDC role from accessing secrets across every namespace in an Amazon EKS cluster?"
    answer: "Retire the legacy kube-system/aws-auth ConfigMap by migrating the cluster to 'authenticationMode = API', give each microservice repository its own distinct IAM OIDC role, and map each role to a namespace-scoped EKS Access Entry (access_scope.type = 'namespace') rather than a cluster-wide ClusterRoleBinding."
---

If you ask ten platform engineering teams whether their GitHub Actions to Amazon Web Services (`AWS`) OpenID Connect (`OIDC`) federation is secure, nine of them will show you this IAM role trust policy and say yes:

```json
{
  "Effect": "Allow",
  "Principal": {
    "Federated": "arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com"
  },
  "Action": "sts:AssumeRoleWithWebIdentity",
  "Condition": {
    "StringEquals": {
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      "token.actions.githubusercontent.com:sub": "repo:acme-org/infra-tools:ref:refs/heads/main"
    }
  }
}
```

At first glance, it checks the boxes in every standard tutorial: no static AWS access keys in GitHub Secrets, no wildcard `*` in `StringLike`, `aud` pinned to `sts.amazonaws.com`, and `sub` pinned strictly to `ref:refs/heads/main` on a single repository (`acme-org/infra-tools`).

Now ask a harder question: **if a single developer's GitHub Personal Access Token (`PAT`) or workstation session is compromised and pushes a new file—`.github/workflows/diag.yml`—to `main` on `acme-org/infra-tools`, what stops that rogue workflow from assuming your production AWS IAM role?**

With the default GitHub OIDC subject claim format, **nothing**.

And once that workflow assumes the role, a second common "least-privilege" default—attaching AWS's managed `ReadOnlyAccess` policy to a CI diagnostics or compliance role—turns a read-only probe into a complete credential dump of every `.tfstate` file in the account.

While auditing multi-account cloud and Infrastructure-as-Code (`IaC`) trust boundaries (the infrastructure side of our [coding-agent least-privilege work](/blog/coding-agent-least-privilege-cce/) and [Terraform policy management](/blog/manage-ai-agent-policies-terraform/)), we cataloged six recurring architectural gaps that determine whether a compromised CI token has a blast radius of zero or a blast radius of an entire cloud organization.

Here is the anatomy of those gaps and the exact, copy-pasteable blueprints that close them.

*Note: All account numbers, organization names, repository names, and role identifiers in this post are generalized placeholders.*

**Key takeaways**

- **Branch-pinned OIDC (`ref:refs/heads/main`) does not check which workflow file is running.** Customize your GitHub organization's OIDC `sub` claim template to include `job_workflow_ref` so AWS STS validates the exact `.github/workflows/<file>.yml@refs/heads/main` path.
- **Split `ci-plan` from `ci-apply` at a Protected GitHub Environment boundary.** Bind mutating roles to `environment:<prod-env>` with required reviewers and branch restrictions; never let a single role run both PR plans and production mutations.
- **Treat AWS `ReadOnlyAccess` as a secret-exfiltration primitive in Terraform accounts.** `ReadOnlyAccess` includes `s3:GetObject` on `*`, allowing any holder to download every plaintext `.tfstate` file in the account. Replace it with `SecurityAudit`, add an S3 Bucket Policy explicit `Deny` on your state bucket, isolate per-root state prefixes, and turn on OpenTofu state encryption.
- **Enforce hard invariants at the AWS Organizations Root with SCPs.** Ban static IAM users and access keys (`iam:CreateUser`, `iam:CreateAccessKey`), block `AdministratorAccess` attachments on OIDC roles, and prevent CI roles from self-escalating via `iam:PutRolePolicy` on themselves.
{: .key-takeaways}

---

![Three-pillar cloud and IaC security blueprint: GitHub OIDC job_workflow_ref subject claims, closing the ReadOnlyAccess Terraform state trap, and AWS Organizations SCP guardrails](/assets/images/diagrams/go-agents/github-oidc-job-workflow-ref-tfstate-guardrails.svg)

---

## Pillar 1: Why `sub = repo:org/repo:ref:refs/heads/main` Trusts Rogue Workflows—and How `job_workflow_ref` Closes It

When a GitHub Actions workflow requests an OIDC JWT for `sts.amazonaws.com`, GitHub signs a token containing dozens of claims (`sub`, `aud`, `repository`, `ref`, `sha`, `actor`, `workflow`, `job_workflow_ref`).

Here is the catch in AWS IAM: **for standard external OIDC identity providers, AWS STS only exposes the standard OIDC claims (`sub`, `aud`, `amr`, `oaud`) as IAM condition keys.** You cannot simply write `"token.actions.githubusercontent.com:job_workflow_ref": "..."` in a standard AWS IAM trust policy unless that value is part of `sub`!

And by default, GitHub constructs `sub` from just two fields—`repo` and `context`:

```json
{
  "aud": "sts.amazonaws.com",
  "sub": "repo:acme-org/infra-tools:ref:refs/heads/main",
  "job_workflow_ref": "acme-org/infra-tools/.github/workflows/rogue_probe.yml@refs/heads/main"
}
```

Because `job_workflow_ref` sits outside `sub`, AWS STS sees `"sub": "repo:acme-org/infra-tools:ref:refs/heads/main"` whether the caller is your legitimate `.github/workflows/rds-rotation.yaml` or a newly pushed `.github/workflows/rogue_probe.yml` triggered via `workflow_dispatch`.

### Step 1: Customize the GitHub Organization OIDC `sub` Claim Template

GitHub supports an organization-wide API (`PUT /orgs/{org}/actions/oidc/customization/sub`) that lets you customize the exact claim keys concatenated into `sub` across every repository in the organization (unless a repository explicitly opts out):

```bash
gh api \
  --method PUT \
  -H "Accept: application/vnd.github+json" \
  /orgs/acme-org/actions/oidc/customization/sub \
  --input - << 'EOF'
{
  "include_claim_keys": [
    "repo",
    "context",
    "job_workflow_ref"
  ]
}
EOF
```

The moment you apply that 7-line template, every OIDC JWT minted across `acme-org` emits a `sub` claim that permanently binds the repository, the branch or environment context, **and the exact workflow file path and ref**:

```text
# Branch context:
repo:acme-org/infra-tools:ref:refs/heads/main:job_workflow_ref:acme-org/infra-tools/.github/workflows/rds-rotation.yaml@refs/heads/main

# Protected GitHub Environment context:
repo:acme-org/infra-tools:environment:prod:job_workflow_ref:acme-org/infra-tools/.github/workflows/rds-rotation.yaml@refs/heads/main
```

Now look at what happens if a compromised token pushes `.github/workflows/rogue_probe.yml` to `main`: its `sub` ends with `...:job_workflow_ref:acme-org/infra-tools/.github/workflows/rogue_probe.yml@refs/heads/main`. **AWS STS rejects `AssumeRoleWithWebIdentity` immediately with `AccessDenied`.**

### Step 2: Mandatory Plan vs. Apply Role Separation with Protected Environments

Even with `job_workflow_ref` pinned, a single IAM role should never serve both pull-request `tofu plan` runs and production `tofu apply` runs:

```mermaid
flowchart LR
    PR["Pull Request / Branch Push"] --> PLAN["Role: workload-ci-plan<br/>sub = ...:pull_request:job_workflow_ref:...plan.yml"]
    PLAN --> PPERM["Permissions:<br/>• Scoped Describe*/List*<br/>• Read own s3://states/workload/*<br/>• 0 SecretsManager GetSecretValue<br/>• 0 iam:Put*/Attach*"]
    MERGE["Merge to main +<br/>GitHub Protected Environment 'prod'<br/>(Required Reviewer + Branch Gate)"] --> APPLY["Role: workload-ci-apply<br/>sub = ...:environment:prod:job_workflow_ref:...apply.yml"]
    APPLY --> APERM["Permissions:<br/>• Scoped resource mutations<br/>• Mandatory PermissionsBoundary<br/>• No self-policy mutation"]
    style PLAN fill:#f4f8fc,stroke:#1e4e68,stroke-width:1.8px
    style APPLY fill:#e8f3ee,stroke:#1f6f50,stroke-width:2px
```

1. **`<workload>-ci-plan` (Read-Only Plan Role):**
   - Bound to `plan.yml`'s `job_workflow_ref`.
   - Granted only the `Describe*`/`Get*`/`List*` actions needed by that OpenTofu root plus read access to its own state key (`s3://acme-tfstate/workload/*`).
   - **Never** granted `secretsmanager:GetSecretValue` on customer application secrets, **never** granted `secretsmanager:ListSecrets`, and **never** granted `ReadOnlyAccess`.
2. **`<workload>-ci-apply` (Mutating Apply Role):**
   - Bound to `environment:prod` **and** `apply.yml`'s `job_workflow_ref`.
   - In GitHub Settings → Environments → `prod`, enforce **Deployment branches: `main` only** (which blocks feature or attacker branches from targeting the `prod` environment even before AWS STS is called) and **Required reviewers** for core infrastructure roots.

---

## Pillar 2: Why AWS `ReadOnlyAccess` Is an Admin Backdoor in Terraform Accounts

Here is a trivia question that catches even seasoned AWS architects off guard:

> *You create an IAM role for a cost analyzer, an AI compliance scanner, or a CI diagnostics job and attach the AWS-managed policy `arn:aws:iam::aws:policy/ReadOnlyAccess`. Can that role read your production RDS database master passwords, Slack webhook URLs, and OAuth client secrets?*

In any AWS account that stores Terraform or OpenTofu state in S3, **the answer is yes.**

Why? Because AWS's managed `ReadOnlyAccess` policy includes:

```json
{
  "Effect": "Allow",
  "Action": [
    "s3:Get*",
    "s3:List*"
  ],
  "Resource": "*"
}
```

And what sits inside `s3://acme-prod-tfstate/*/terraform.tfstate`? Every resource attribute Terraform manages—including `aws_db_instance.password`, `random_password.result`, Kubernetes `kubernetes_secret` data maps, and third-party API keys—serialized in **cleartext JSON**. Anyone who assumes a role with `ReadOnlyAccess` can run `aws s3 sync s3://acme-prod-tfstate/ /tmp/loot/` and walk away with every secret in the account in five seconds.

### The Four-Layer Defense for Terraform / OpenTofu State

Closing the `.tfstate` blast radius requires four layered controls:

#### 1. Replace `ReadOnlyAccess` with `SecurityAudit` (or Scoped Describe Policies)
Whenever a human auditor, CSPM scanner, or diagnostic role needs read-only visibility into AWS configuration metadata, attach `arn:aws:iam::aws:policy/SecurityAudit` (or `ViewOnlyAccess`) instead of `ReadOnlyAccess`. `SecurityAudit` allows inspecting IAM policies, security groups, VPCs, and bucket ACLs **without granting `s3:GetObject` on bucket contents**.

#### 2. Attach an Explicit `Deny` Bucket Policy on Every State Bucket
Never rely solely on IAM role policies to protect your state bucket; a single role accidentally granted `s3:*` or `ReadOnlyAccess` in the same account will bypass IAM-side omission. Put an explicit **`Deny` on `s3:GetObject` and `s3:PutObject`** directly on the S3 state bucket policy for every principal except your designated IaC execution roles:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DenyStateObjectAccessExceptDesignatedIaCRoles",
      "Effect": "Deny",
      "Principal": "*",
      "Action": [
        "s3:GetObject",
        "s3:GetObjectVersion",
        "s3:PutObject",
        "s3:DeleteObject"
      ],
      "Resource": "arn:aws:s3:::acme-prod-tfstate/*",
      "Condition": {
        "ArnNotLike": {
          "aws:PrincipalArn": [
            "arn:aws:iam::111122223333:role/iac-*-ci-plan",
            "arn:aws:iam::111122223333:role/iac-*-ci-apply",
            "arn:aws:iam::111122223333:role/aws-reserved/sso.amazonaws.com/*/AWSReservedSSO_PlatformAdmin_*"
          ]
        }
      }
    }
  ]
}
```

With this bucket policy attached, even a role holding `ReadOnlyAccess` or `s3:*` in the account gets an explicit `AccessDenied` when it tries to download a `.tfstate` object.

#### 3. Per-Root State Prefix Isolation
Do not give every microservice's CI role `s3:GetObject` on `arn:aws:s3:::acme-prod-tfstate/*`. Scope each workload's plan/apply role strictly to its own prefix (`arn:aws:s3:::acme-prod-tfstate/services/billing/*`) so a compromise in one repository cannot read the state file of your core RDS or EKS cluster.

#### 4. Adopt OpenTofu Client-Side State Encryption and `ephemeral` Resources
OpenTofu (`v1.7+` / `v1.8+`) supports native **client-side state and plan encryption** backed by AWS KMS, GCP KMS, or PBKDF2, as well as **`ephemeral` resources and write-only attributes**:

```hcl
terraform {
  encryption {
    key_provider "aws_kms" "state_key" {
      kms_key_id = "arn:aws:kms:us-west-2:111122223333:key/mrk-tfstate-key"
      region     = "us-west-2"
      key_spec   = "AES_256"
    }
    method "aes_gcm" "state_method" {
      keys = key_provider.aws_kms.state_key
    }
    state {
      method   = method.aes_gcm.state_method
      enforced = true
    }
    plan {
      method   = method.aes_gcm.state_method
      enforced = true
    }
  }
}
```

With `encryption { state { enforced = true } }`, the `.tfstate` object sitting in S3 is an AES-256-GCM ciphertext blob. Even if an attacker obtains `s3:GetObject` on the bucket, the file is useless without `kms:Decrypt` permission on the dedicated state KMS key.

---

## Pillar 3: Eliminating Self-Escalating CI Roles, Static IAM Keys, and Shared EKS `system:masters`

During our multi-account audit, three additional privilege-escalation patterns appeared repeatedly across sandbox, staging, and production accounts:

### 1. The Self-Escalating CI Role (`iam:PutRolePolicy` on Self)
It is surprisingly common for an IaC role that manages application IAM roles to be granted:

```json
{
  "Effect": "Allow",
  "Action": ["iam:PutRolePolicy", "iam:AttachRolePolicy"],
  "Resource": "arn:aws:iam::111122223333:role/*"
}
```

or even an explicit statement granting `iam:PutRolePolicy` on **its own role ARN** (added years ago so a CI diagnostic script could attach temporary permissions). Any role that can call `iam:PutRolePolicy` or `iam:AttachRolePolicy` on itself—or on a role it can assume or pass—is **mathematically equivalent to `AdministratorAccess` in a single API call**.

**The Fix:**
1. **Explicit self-mutation deny:** Every CI role that must manage workload IAM roles carries an explicit `Deny` on mutating its own role ARN (`NotResource` or explicit `Deny` on `arn:aws:iam::111122223333:role/iac-*-ci-*`).
2. **Mandatory Permissions Boundary:** Require every role created or modified by CI to carry a pre-approved `iam:PermissionsBoundary` policy (which caps the maximum permissions the child role can ever exercise), and scope `iam:AttachRolePolicy` with `ArnEquals: {"iam:PolicyARN": [...]}` so `AdministratorAccess` can never be attached.
3. **Never grant `secretsmanager:ListSecrets` to CI roles:** Derive exact secret ARNs from declarative configuration (or enforce an ABAC tag condition `"StringEquals": {"secretsmanager:ResourceTag/AllowedConsumer": "${aws:PrincipalTag/Service}"}`). Not having `secretsmanager:ListSecrets` prevents blind secret enumeration even if a role has overly broad read permissions.

### 2. AWS Organizations SCPs: Banning Static IAM Access Keys & Unbounded OIDC Admins
In multi-account organizations (`10+` accounts across dev, staging, demo, and prod), manual code review will eventually miss a "temporary" ClickOps role or static IAM user created in a sandbox account. Attach two **Service Control Policies (`SCPs`)** at the AWS Organizations Root/OU level (which apply even to principals holding `AdministratorAccess` inside member accounts):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DenyStaticIAMUsersAndAccessKeysOrgWide",
      "Effect": "Deny",
      "Action": [
        "iam:CreateUser",
        "iam:CreateAccessKey",
        "iam:CreateLoginProfile"
      ],
      "Resource": "*"
    },
    {
      "Sid": "DenyAdminAttachmentWithoutPermissionsBoundary",
      "Effect": "Deny",
      "Action": [
        "iam:AttachRolePolicy",
        "iam:PutRolePolicy"
      ],
      "Resource": "arn:aws:iam::*:role/*oidc*",
      "Condition": {
        "ArnEquals": {
          "iam:PolicyARN": "arn:aws:iam::aws:policy/AdministratorAccess"
        }
      }
    }
  ]
}
```

Banning `iam:CreateUser` and `iam:CreateAccessKey` at the SCP layer does two things at once: it forces teams to use **EKS Pod Identity / IRSA**, **AWS SSO (`IAM Identity Center`)**, and **GitHub OIDC** instead of long-lived keys—and if an attacker ever compromises a role in a member account, they cannot establish persistence by minting static backdoor IAM access keys.

### 3. Replacing Shared Cluster-Wide EKS OIDC Roles and `kube-system/aws-auth`
Finally, check how your GitHub Actions deploy workflows authenticate to Amazon Elastic Kubernetes Service (`EKS`):

- **Anti-pattern 1:** Sharing a single `github-eks-deploy-role` across 15 microservice repositories and binding that role in Kubernetes to a `ClusterRole` that can `get/list/patch` `secrets` and `externalsecrets` across **all namespaces**. If any one of the 15 repositories is compromised, it can read every customer and service secret in the cluster.
- **Anti-pattern 2:** Retaining the legacy `kube-system/aws-auth` ConfigMap where worker node group roles or legacy automation users are accidentally mapped to `system:masters`.

**The Target EKS Architecture:**
1. Set `authenticationMode = "API"` on the EKS cluster and delete the legacy `kube-system/aws-auth` ConfigMap once all entries are migrated.
2. Give each service repository its own OIDC role (`<service>-eks-deploy-role`, pinned to that repo's deploy workflow via `job_workflow_ref` and `environment:prod`).
3. Map each role to a **namespace-scoped EKS Access Entry** (`access_scope { type = "namespace", namespaces = ["service-ns"] }`) so a deployment workflow can only touch resources inside its own Kubernetes namespace.

---

## Quick Audit Checklist for Your Cloud & IaC Estates

You can check all six invariants across an AWS account in under five minutes with three CLI commands:

1. **Find OIDC roles missing `job_workflow_ref` or `aud`, or attached to `AdministratorAccess`:**
   Inspect `aws iam list-roles` where `AssumeRolePolicyDocument` contains `token.actions.githubusercontent.com`. Flag any role whose `sub` condition ends in `:*`, lacks `:job_workflow_ref:`, or has `AdministratorAccess` attached.
2. **Find roles with `ReadOnlyAccess` or unconstrained `s3:GetObject` that can reach `.tfstate` buckets:**
   Run `aws iam list-entities-for-policy --policy-arn arn:aws:iam::aws:policy/ReadOnlyAccess` and verify every Terraform state bucket has an explicit `Deny` bucket policy with an `aws:PrincipalArn` allowlist.
3. **Find static IAM access keys and self-escalating roles:**
   Run `aws iam generate-credential-report` to inventory active `access_key_1_active` / `access_key_2_active` rows, and lock the door permanently with the `DenyStaticIAMUsersAndAccessKeysOrgWide` SCP.
