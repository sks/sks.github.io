---
layout: post
title: "Hardening Multi-Account AWS Bastion Hubs and EKS Trust Boundaries: sts:ExternalId Rotation, Tag-Based ABAC, and the eks:* Escalation Trap"
date: 2026-11-30 12:00:00 -0800
mermaid: true
description: "In multi-account AWS platforms, a central bastion role that trusts aws:PrincipalOrgID and assumes arn:aws:iam::*:role/* becomes an internal confused-deputy pivot hub. Combine that with wildcard eks:* permissions (which allow instant cluster takeover via eks:CreateAccessEntry), unscoped External Secrets Operator IRSA prefixes, and single-value sts:ExternalId rotation outages, and you have four hidden privilege-escalation paths. Here is how to close all four in OpenTofu."
image: /assets/images/diagrams/go-agents/bastion-externalid-rotation-eks-pod-identity.svg
tags: [aws, iam, eks, kubernetes, security, opentofu, terraform, karpenter, least-privilege]
permalink: /blog/hardening-aws-bastion-externalid-rotation-eks-pod-identity/
faqs:
  - question: "Why is aws:PrincipalOrgID insufficient on a central bastion or hub IAM role's trust policy?"
    answer: "An AWS Organization contains accounts with very different trust levels: developer sandboxes, demo environments, staging, and production. If your central bastion role trusts any principal with aws:PrincipalOrgID == 'o-xxxx' and holds outbound sts:AssumeRole permissions into member accounts, any compromised workload or developer role in a sandbox account can assume the bastion role and pivot laterally into sibling accounts. Always pin the exact caller role ARNs on the bastion trust policy and require an explicit ABAC tag (such as aws:ResourceTag/platform:bastion-target == 'true') on outbound target roles."
  - question: "How do you rotate sts:ExternalId across dozens of cross-account AWS IAM roles without causing downtime?"
    answer: "AWS IAM StringEquals conditions accept an array of strings (acting as a logical OR). To rotate an ExternalId without downtime: (1) update the target IAM role's trust policy in OpenTofu to accept both [new_external_id, legacy_external_id]; (2) update the caller's vault or configuration to send new_external_id; (3) verify via CloudTrail that zero AssumeRole calls use legacy_external_id; and (4) remove legacy_external_id from the target role's trust policy."
  - question: "Why is granting eks:* to an IAM role equivalent to full Kubernetes cluster administrator access?"
    answer: "Since AWS introduced the EKS Access Entries API, eks:* includes eks:CreateAccessEntry and eks:AssociateAccessPolicy. Any IAM principal with those two permissions can register itself (or any other IAM role) on the EKS cluster and attach arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy (cluster-wide system:masters equivalent) in two API calls. Integration and diagnostic roles that only need to talk to the Kubernetes API should be restricted to eks:DescribeCluster, eks:ListClusters, and eks:AccessKubernetesApi."
  - question: "How should External Secrets Operator (ESO) IRSA roles be scoped in shared AWS accounts?"
    answer: "Never grant secretsmanager:GetSecretValue on Resource '*' to an External Secrets Operator role. In a shared account hosting multiple EKS clusters or RDS databases, Resource '*' lets any developer who can create an ExternalSecret custom resource pull RDS master passwords (rds!*) or secrets belonging to another cluster. Scope ESO's IAM policy strictly to arn:aws:secretsmanager:region:account:secret:${cluster_prefix}/* and add an explicit Deny on rds!*."
  - question: "What conditions should be enforced on an EKS Pod Identity trust policy for controllers like Karpenter?"
    answer: "When trusting pods.eks.amazonaws.com with sts:AssumeRole and sts:TagSession, add StringEquals conditions on aws:RequestTag/eks-cluster-arn (or PrincipalTag), aws:RequestTag/kubernetes-namespace, and aws:RequestTag/kubernetes-service-account so only the exact controller service account in the designated cluster and namespace can assume the node-provisioning role."
---

In any multi-account AWS architecture—whether you run a SaaS control plane that connects to customer Bring-Your-Own-Cloud (`BYOC`) accounts or a platform hub that manages multiple internal AWS accounts—you eventually build a **Bastion Hub** (`sts:AssumeRole` spoke-and-hub) and a set of **Amazon Elastic Kubernetes Service (`EKS`)** clusters.

Across multi-account AWS and EKS architectures, four subtle privilege-escalation paths frequently pass standard CIS benchmark scanners:

1. **The Internal Confused-Deputy Bastion Pivot:** A bastion role that trusts `aws:PrincipalOrgID` on ingress and holds `sts:AssumeRole` on `arn:aws:iam::*:role/*` on egress—turning any sandbox account in the AWS Organization into a lateral bridge into sibling accounts.
2. **The `sts:ExternalId` Rotation Catch-22:** Rotating a legacy `ExternalId` across cross-account target roles breaks live production traffic unless the IAM trust policy supports a dual-ID grace window.
3. **The `eks:*` Cluster-Takeover Trap:** Granting `eks:*` to a role intended for read-only Kubernetes diagnostics silently includes `eks:CreateAccessEntry` and `eks:AssociateAccessPolicy`—allowing any holder to grant themselves `AmazonEKSClusterAdminPolicy` in two API calls.
4. **Over-Broad EKS Add-On Trust (`ESO`, `Karpenter`, and Launch Templates):** External Secrets Operator (`ESO`) roles with `secretsmanager:GetSecretValue` on `*`, and cluster upgrade workflows that can modify arbitrary EC2 Launch Templates (`user-data` injection).

Here is the anatomy of each escalation path and the OpenTofu patterns that close them.

**Key takeaways**

- **`aws:PrincipalOrgID` is a ceiling, never an allowlist for a bastion.** Pin exact caller role ARNs on the bastion's trust policy, require `sts:ExternalId` on every spoke assumption, and add an explicit `DenyInternalOrgAccountsWithoutTag` statement so the bastion can only assume internal roles tagged `platform:bastion-target = "true"`.
- **Use array-valued `sts:ExternalId` conditions for zero-downtime secret rotation.** AWS IAM evaluates `"StringEquals": {"sts:ExternalId": ["new-id", "legacy-id"]}` as a logical `OR`, letting you roll target trust policies and caller secrets independently.
- **Never grant `eks:*` to workload or integration roles.** Replace `eks:*` with `eks:Describe*`, `eks:List*`, and `eks:AccessKubernetesApi` so callers cannot mint cluster-admin access entries via `eks:CreateAccessEntry`.
- **Scope EKS controllers by prefix and session tags.** Lock ESO IRSA roles to `secret:${cluster_prefix}/*` (with an explicit `Deny` on `rds!*` auto-managed passwords), pin Karpenter Pod Identity to `(cluster-arn, namespace, service-account)`, and gate `ec2:CreateLaunchTemplateVersion` by `ec2:ResourceTag/eks:cluster-name`.
{: .key-takeaways}

---

![Hardening Multi-Account AWS Bastion Hubs and EKS Trust Boundaries in OpenTofu](/assets/images/diagrams/go-agents/bastion-externalid-rotation-eks-pod-identity.svg)

---

## 1. Closing the Internal Confused-Deputy Bastion Pivot

Why do multi-account platforms use a dedicated **Bastion Account** (`222233334444`) in the first place? Because external customers and internal target accounts want to allowlist **one deterministic AWS account and role ARN** (`arn:aws:iam::222233334444:role/platform-bastion`) in their cross-account trust policies rather than tracking dozens of ephemeral EKS worker nodes or Lambda roles.

The danger arises when engineers take two shortcuts on that bastion role:

- **Ingress Shortcut:** Setting the bastion role's `AssumeRolePolicyDocument` to allow `Principal: "*"` conditioned only on `"StringEquals": {"aws:PrincipalOrgID": "o-acmeorg123"}`.
- **Egress Shortcut:** Giving the bastion role an outbound policy of `"Action": "sts:AssumeRole", "Resource": "arn:aws:iam::*:role/*"`.

Think about what those two shortcuts mean together: **every IAM role in every developer sandbox account inside `o-acmeorg123` can assume `platform-bastion`, and from `platform-bastion` can assume any role across your internal or customer accounts that trusts the bastion.**

### The Three-Part Bastion Lockdown

We replaced that open hub with three interlocking controls in OpenTofu:

1. **Pin Exact Platform Caller ARNs on Ingress:** Only the specific control-plane workload roles (`arn:aws:iam::111122223333:role/control-plane-connector`) may assume `platform-bastion`. `aws:PrincipalOrgID` remains as an additional `Deny` guardrail, never as the sole `Allow` condition.
2. **Require `platform:bastion-target = "true"` on All Internal Spoke Roles (`DenyInternalOrgAccountsWithoutTag`):** Even if an internal role in a dev or prod account accidentally lists `platform-bastion` in its trust policy, the bastion's own outbound IAM policy explicitly **denies** `sts:AssumeRole` into any internal organization account unless the target role carries the explicit tag `platform:bastion-target = "true"`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowAssumeTaggedOrCustomerTargetRoles",
      "Effect": "Allow",
      "Action": "sts:AssumeRole",
      "Resource": "arn:aws:iam::*:role/*"
    },
    {
      "Sid": "DenyInternalOrgAccountsWithoutBastionTargetTag",
      "Effect": "Deny",
      "Action": "sts:AssumeRole",
      "Resource": [
        "arn:aws:iam::111122223333:role/*",
        "arn:aws:iam::333344445555:role/*",
        "arn:aws:iam::444455556666:role/*"
      ],
      "Condition": {
        "StringNotEquals": {
          "aws:ResourceTag/platform:bastion-target": "true"
        }
      }
    },
    {
      "Sid": "NeverAssumeAdminOrMutateIAMFromBastion",
      "Effect": "Deny",
      "Action": "sts:AssumeRole",
      "Resource": [
        "arn:aws:iam::*:role/*Admin*",
        "arn:aws:iam::*:role/*admin*",
        "arn:aws:iam::*:role/OrganizationAccountAccessRole",
        "arn:aws:iam::*:role/AWSReservedSSO_*"
      ]
    }
  ]
}
```

3. **Declarative Tag Enforcement on Legitimate Target Roles:** Every legitimate spoke role (such as `telemetry-evidence-reader`) is codified in OpenTofu with `tags = { "platform:bastion-target" = "true" }` and a mandatory per-tenant `sts:ExternalId`.

---

## 2. Zero-Downtime `sts:ExternalId` Rotation Across Multi-Account Spokes

When you need to rotate the `sts:ExternalId` shared between a control-plane vault and dozens of spoke AWS accounts, a naive update causes immediate outages:
- If you update the spoke IAM role's trust policy in OpenTofu first, in-flight requests from the control plane (still sending the old `ExternalId` cached in memory) fail with `AccessDenied`.
- If you update the control plane's vault secret first, every request fails until `tofu apply` finishes across all spoke accounts.

The clean solution uses a feature built directly into AWS IAM policy evaluation: **multi-valued `StringEquals` arrays**.

In AWS IAM JSON policies, `"StringEquals": {"sts:ExternalId": ["id-v2-new", "id-v1-legacy"]}` evaluates to `true` if the incoming `sts:AssumeRole` call provides **either** `id-v2-new` **or** `id-v1-legacy`:

```hcl
variable "accepted_external_ids" {
  description = "List of accepted sts:ExternalId values (supports dual-ID grace window during rotation)"
  type        = list(string)
  validation {
    condition     = length(var.accepted_external_ids) >= 1 && length(var.accepted_external_ids) <= 2
    error_message = "accepted_external_ids must contain 1 primary ID (and at most 1 legacy ID during rotation)."
  }
}

data "aws_iam_policy_document" "spoke_trust" {
  statement {
    sid     = "AllowBastionWithPinnedExternalId"
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "AWS"
      identifiers = [var.bastion_role_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "sts:ExternalId"
      values   = var.accepted_external_ids
    }
  }
}
```

With `accepted_external_ids` modeled as a bounded `list(string)`:

```mermaid
sequenceDiagram
    participant TF as OpenTofu (Spoke IAM)
    participant STS as AWS STS (Target Account)
    participant VLT as Control-Plane Vault & Workers

    Note over TF,VLT: Phase 1 — Open Dual-ID Grace Window
    TF->>STS: Apply accepted_external_ids = ["ext-v2-new", "ext-v1-legacy"]
    VLT->>STS: AssumeRole(ExternalId="ext-v1-legacy") -> 200 OK
    Note over TF,VLT: Phase 2 — Rotate Vault Secret & Refresh Workers
    VLT->>VLT: Rotate secret to "ext-v2-new" (on wake / schedule)
    VLT->>STS: AssumeRole(ExternalId="ext-v2-new") -> 200 OK
    Note over TF,VLT: Phase 3 — Verify 0 Legacy Calls in CloudTrail & Close Window
    TF->>STS: Apply accepted_external_ids = ["ext-v2-new"]
```

Zero failed requests, zero coordinated maintenance windows, and a hard validation rule that prevents anyone from leaving more than two IDs active during a migration.

---

## 3. Four Kubernetes-to-AWS Privilege Escalation Paths (and Their OpenTofu Fixes)

Once a role reaches an AWS account that hosts Amazon EKS clusters, the boundary between **AWS IAM** and **Kubernetes RBAC** becomes the highest-value control surface. Here are four escalation paths to check across your EKS modules:

### Escalation Path 1: Why `eks:*` Is Equivalent to `cluster-admin`
A common anti-pattern when setting up a CI runner or diagnostics role is granting `"Action": "eks:*", "Resource": "*"` so the role can discover clusters and connect to the Kubernetes API.

Before 2024, `eks:*` mostly controlled control-plane lifecycle (`CreateCluster`, `DeleteCluster`, `UpdateClusterConfig`). Today, **`eks:*` includes the EKS Access Entries API**:
- `eks:CreateAccessEntry`
- `eks:AssociateAccessPolicy`

Any principal holding `eks:*` can run two AWS CLI commands to register itself as an EKS Access Entry and attach `arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy`—gaining full `system:masters`-equivalent control over every namespace and secret inside the Kubernetes cluster, even if Kubernetes RBAC previously denied it!

**The Fix:** Any role that only needs to discover clusters and authenticate to the Kubernetes API must be restricted to three read-only actions:

```json
{
  "Sid": "EKSReadAndK8sApiHandshakeOnly",
  "Effect": "Allow",
  "Action": [
    "eks:DescribeCluster",
    "eks:ListClusters",
    "eks:AccessKubernetesApi"
  ],
  "Resource": "*"
}
```

With those three actions, AWS IAM permits the TLS/OIDC handshake to the EKS API server, and **in-cluster Kubernetes `RoleBinding`s** remain the sole authority over what the caller can read or mutate.

### Escalation Path 2: Unscoped External Secrets Operator (`ESO`) IRSA Roles
External Secrets Operator (`ESO`) runs inside Kubernetes and uses IAM Roles for Service Accounts (`IRSA`) or EKS Pod Identity to sync secrets from AWS Secrets Manager into Kubernetes `Secret` objects.

If ESO's IAM role is granted `secretsmanager:GetSecretValue` on `Resource: "*"`, then **any principal that can create or edit an `ExternalSecret` custom resource in any namespace ESO watches can exfiltrate any secret in the entire AWS account**—including AWS-managed RDS master passwords (`secret:rds!*`) or secrets belonging to a completely different EKS cluster in the same account.

**The Fix:** Scope every cluster's ESO role strictly to its own secret prefix and explicitly deny `rds!*` master database credentials:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowClusterScopedSecretsOnly",
      "Effect": "Allow",
      "Action": [
        "secretsmanager:GetSecretValue",
        "secretsmanager:DescribeSecret"
      ],
      "Resource": [
        "arn:aws:secretsmanager:us-west-2:111122223333:secret:eks-prod-1/*"
      ]
    },
    {
      "Sid": "DenyRawRDSMasterManagedSecrets",
      "Effect": "Deny",
      "Action": "secretsmanager:GetSecretValue",
      "Resource": "arn:aws:secretsmanager:*:111122223333:secret:rds!*"
    }
  ]
}
```

### Escalation Path 3: Unpinned `pods.eks.amazonaws.com` Trust on Karpenter Pod Identity
When migrating controllers like **Karpenter** (which holds permissions to launch EC2 instances and pass node IAM roles via `iam:PassRole`) from IRSA to **EKS Pod Identity** (`pods.eks.amazonaws.com`), a bare trust policy without session-tag conditions allows any pod identity association in the account to bind the role.

Always pin the cluster ARN, namespace, and Kubernetes service account on the Pod Identity trust policy:

```json
{
  "Effect": "Allow",
  "Principal": {
    "Service": "pods.eks.amazonaws.com"
  },
  "Action": [
    "sts:AssumeRole",
    "sts:TagSession"
  ],
  "Condition": {
    "StringEquals": {
      "aws:RequestTag/eks-cluster-arn": "arn:aws:eks:us-west-2:111122223333:cluster/eks-prod-1",
      "aws:RequestTag/kubernetes-namespace": "karpenter",
      "aws:RequestTag/kubernetes-service-account": "karpenter"
    }
  }
}
```

### Escalation Path 4: Worker Node `system:masters` and Unscoped Launch Template Edits
Finally, check two node-level invariants across your EKS modules:
1. **Never map an EC2 worker node role (`eks-node-group-role`) to `system:masters`.** Worker nodes must map strictly to {% raw %}`system:node:{{EC2PrivateDNSName}}`{% endraw %} with groups `["system:bootstrappers", "system:nodes"]` (so the Kubelet's `NodeRestriction` admission plugin limits each node to reading only the secrets mounted by pods actually scheduled onto that node).
2. **Scope `ec2:CreateLaunchTemplateVersion` by cluster tag.** If an automated EKS upgrade workflow needs to bump AMI versions on node-group Launch Templates, require `"StringEquals": {"ec2:ResourceTag/eks:cluster-name": "${var.cluster_name}"}` on `ec2:CreateLaunchTemplateVersion` and `ec2:ModifyLaunchTemplate` so it can never inject `user-data` into non-EKS EC2 instances.
