---
layout: post
title: "Code Is Cheap, Review Is Not: What AI Coding Agents Mean for Cloud Security Posture"
date: 2026-12-08 09:00:00 -0800
mermaid: true
description: "AI coding agents made code cheap and review scarce, so cloud security posture now drifts in the pull request. Review what a change lets software do."
image: /assets/images/og-governance.png
tags: [ai-agents, ai-coding, cce, security, cloud-security, least-privilege, iam, platform-engineering]
permalink: /blog/code-is-cheap-review-is-not-cloud-security-posture/
faqs:
  - question: "Why does AI-generated code affect cloud security posture?"
    answer: "Every change can widen what software is allowed to do in the cloud: a new service, a delete permission, a wildcard grant. Agents produce those changes faster than people review them, and they tend to grant broad access when they cannot tell what is needed. Posture drift now starts in the pull request, before any cloud scanner sees it."
  - question: "Can't cloud security posture tools catch over-permissioned access after deployment?"
    answer: "They see what is granted and used in running accounts, which is valuable. But they see it after deployment, they cannot tell you which change or which line of code asked for the access, and they have no runtime history for a service that has not run yet. They complement a check at review time, they do not replace it."
  - question: "Should AI agents review the code other AI agents write?"
    answer: "They can help, but an agent reviewing an agent's diff has the same blind spot: a code diff does not say what cloud access the change implies. Give the reviewer, human or agent, a summary of the capabilities the change adds, and gate the risky ones on a named owner."
  - question: "How do you tell agent-written changes from human-written ones?"
    answer: "Use the signals agents leave: bot accounts, agent commit trailers, the CI job that opened the pull request. Do not try to detect AI-written code from its content; it is unreliable. Be explicit about gaps, such as an agent used in an editor and committed by a person."
  - question: "What should block a pull request in an agent-heavy codebase?"
    answer: "Not every new SDK call. Block on a short list of risky capability changes: a new cloud service, delete or admin actions, wildcard grants, new access to a sensitive data store, or a new cross-account path. Approve the rest automatically, and record every decision."
  - question: "Is there a free tool that shows the cloud permissions a pull request adds?"
    answer: "Yes. CCE (Code Context Engine) is a free CLI, installed with Homebrew, that lists the cloud operations code calls with file and line evidence and diffs them between branches. cce-action, a free GitHub Action, posts that diff as a comment on every pull request and can block new unreviewed cloud calls."
---

Coding agents made code cheap. They did not make review cheap. Teams open more pull requests than ever, and the number of people who can read them carefully has not grown.

Most of the conversation about that gap is about bugs and vulnerabilities. I want to talk about a quieter consequence: **cloud security posture now drifts in the pull request.** Every agent-written change can widen what your software is allowed to do in the cloud, and nobody reads those changes line by line any more.

I wrote earlier about [least privilege when the agent writes the code](/blog/coding-agent-least-privilege-cce/). This post zooms out: what the shift means for how a security or platform team should think about posture.

**Key takeaways**

- **Review is now the scarce resource,** not code. Plan controls around that.
- **Posture drift starts in the pull request.** By the time a cloud scanner sees an over-broad role, it is deployed and someone depends on it.
- **A code diff hides its cloud impact.** Ten new lines can add a delete permission, and the diff never says so.
- **Review capabilities, not lines.** Summarize what a change lets software do, approve the routine ones automatically, and gate the risky few.
- **Close the loop with runtime.** Compare what the code needs, what is granted and what is used, and remove the difference.
- **Start free today.** `brew install` the CCE CLI and add cce-action to get a cloud capability diff on every pull request.
{: .key-takeaways}

## The numbers behind "review is not cheap"

Surveys from 2025 and 2026 tell a consistent story. They are vendor-run, with self-selected samples, so read them as direction rather than precise size:

- 45% of engineering leaders name **code review capacity as their biggest delivery bottleneck**, and half say pull requests per developer rose at least 25% after adopting AI tools ([LeadDev AI Code Review Report 2026](https://leaddev.com/wp-content/uploads/2026/11/FINALL-AI-Code-Review-Report-2026.pdf)).
- The same report found **47% of organizations rely on AI agents to review the code those agents wrote**, and only 14% have clear, consistently applied review standards for AI-generated code.
- Seven in ten engineers say they **don't fully understand the AI-generated code they approve** ([CodeRabbit survey, via SD Times](https://sdtimes.com/coderabbit-survey-finds-ai-is-producing-code-faster-than-humans-can-validate-it/)).
- Only 19% of security leaders say they have **full visibility into where AI is used** in their code ([Cycode, via BusinessWire](https://www.businesswire.com/news/home/20251105110078/en/Report-Shadow-AI-Crisis-Looms-as-100-of-Companies-Have-AI-Generated-Code-But-81-of-Security-Teams-Lack-Visibility)), and fewer than a third govern how the tools are used ([Black Duck, via Infosecurity Magazine](https://www.infosecurity-magazine.com/news/ai-coding-adoption-governance-lags/)).

Put together: more change, less understanding per change, and less visibility into who or what made it.

## Why cloud posture is where the gap shows

Cloud security posture is the distance between what your software *can* do in the cloud and what it *should* do. Traditionally that distance grew slowly. A person added a feature, asked for a role change, someone on the platform team pushed back on `s3:*`, and they settled somewhere reasonable.

Agents change three things about that.

**They take the easy path on access.** When an agent cannot tell what access a service needs, the fastest way to make the code work is a broad grant. Sonar describes exactly this pattern in [AI-written Terraform](https://www.sonarsource.com/blog/ai-is-writing-more-of-your-terraform/): when the intended access set is unclear, agents fall back to wildcard IAM and open defaults. A wildcard makes the tests pass on the first try, which is what the agent was asked to do.

**The diff hides the impact.** Here is the kind of change that sails through review:

```go
// cleanupExpired removes exports older than the retention window.
func (s *Store) cleanupExpired(ctx context.Context, keys []string) error {
	for _, k := range keys {
		if _, err := s.s3.DeleteObject(ctx, &s3.DeleteObjectInput{
			Bucket: aws.String(s.bucket),
			Key:    aws.String(k),
		}); err != nil {
			return fmt.Errorf("delete %s: %w", k, err)
		}
	}
	return nil
}
```

It is short, it is tidy and it has a test. It also means this service now needs `s3:DeleteObject` on that bucket, where before it could only read and write. If the role was already `s3:*`, nobody will ever notice. If it wasn't, someone will widen it during the deploy, probably by hand, probably more than necessary.

**Posture tools look too late.** Cloud security posture and entitlement management tools read what is granted and used in live accounts. That is valuable, and you need it. But it happens after deployment, it cannot point to the change or the line that asked for the access, and a new service has no runtime history to learn from. By the time the finding arrives, the access is in production and something depends on it.

## Three planes, drifting apart

It helps to think of access as three separate planes:

```mermaid
flowchart LR
    C["What the code needs<br/>(SDK calls in the repository)"]
    G["What is granted<br/>(IAM in Terraform, CDK, Helm)"]
    R["What is used<br/>(audit logs at runtime)"]
    C -- "missing grant: deploy breaks,<br/>someone widens access by hand" --> G
    G -- "unused grant: standing risk,<br/>nobody dares remove it" --> R
    R -- "used but not in code:<br/>leaked key or another workload" --> C
```

- **Code needs more than is granted:** the deploy breaks, and the fix is usually a hurried, over-broad grant.
- **More is granted than is used:** standing risk that nobody removes, because nobody can prove it is safe to remove.
- **Something is used that the code does not ask for:** the interesting one. Another workload is sharing the role, or a credential has leaked.

Before agents, these planes drifted slowly enough that a quarterly access review could pull them back. With code changing at agent speed, the drift outruns any review cadence built for people. The pull request is the only place that sees every change as it happens, so that is where the control has to sit.

## What doesn't work

- **Reading every line harder.** The review bottleneck is the problem, so asking people to review more carefully just moves the queue.
- **Letting an agent review the agent.** It helps for style and obvious bugs, but it has the same blind spot: the diff does not say what cloud access the change implies.
- **Banning agents.** In one survey, 63% of security leaders said they had considered banning AI coding tools and 72% felt forced to allow them anyway ([Venafi, via ITPro](https://www.itpro.com/technology/artificial-intelligence/security-leaders-are-increasingly-worried-about-ai-generated-code)). The tools are staying.
- **Detecting AI-written code from its content.** It is unreliable, and it is the wrong question. A wildcard grant is just as risky when a person writes it.
- **Waiting for the runtime scanner.** Use it, but treat it as the backstop, not the gate.

## What does: review capabilities, not lines

The shift I'd make is simple to say: **stop asking reviewers to infer cloud impact from code, and hand them the impact directly.**

### 1. Summarize what each change lets software do

Derive the cloud actions a change implies from the code itself, statically, and post them on the pull request as a capability diff, not a code diff:

```text
Cloud capability changes in this pull request

+ aws  s3   DeleteObject   exports bucket       store/cleanup.go:42   (new action: delete)
+ aws  sqs  SendMessage    export-events queue  store/notify.go:18    (new service for this repo)
= aws  s3   GetObject, PutObject                (unchanged)

Needs approval: delete action on a data store (owner: data-platform)
Auto-approved: new SQS producer (matches the service's existing pattern)
```

A reviewer can approve that in seconds, because it answers the question they actually care about. Static analysis matters here: you want the same answer every time, for every pull request, without sending the repository to a model and hoping it reads the right files.

### 2. Approve the routine automatically, gate the risky few

A gate that blocks everything gets switched off within a month. Keep the stop list short and explicit:

- a cloud service the repository has never called before
- delete, admin or permission-changing actions
- wildcard actions or resources in the IaC
- new access to a data store marked sensitive
- a new cross-account or cross-environment path

Everything else passes, with the summary attached. Each stop names an owner and a reason, so the approval is a decision, not a rubber stamp.

### 3. Make agent-written changes visible, honestly

You can't detect AI-written code from the code, but you can use the signals that exist: bot accounts, agent commit trailers, the CI job that opened the pull request. Apply stricter rules where you know an agent wrote the change, for example requiring a human owner for any capability gate an agent triggers. Be explicit about the gap: an agent used inside an editor and committed by a person looks human, and squash merges can drop trailers.

### 4. Give the agent the answer before it writes the grant

The cheapest review is the one that never needs to happen. If the agent can ask "what access does this change need?" while it is still writing, it can produce a scoped policy instead of a wildcard. AWS shipped [IAM Policy Autopilot](https://aws.amazon.com/blogs/security/iam-policy-autopilot-an-open-source-tool-that-brings-iam-policy-expertise-to-builders-and-ai-coding-assistants) as an MCP server for exactly this reason. Whatever tool you use, put the access answer inside the agent's loop, not only in CI.

### 5. Close the loop with runtime

Compare the three planes continuously: what the code needs, what the IaC grants and what audit logs show is used. Then turn the difference into pull requests that remove unused grants, with the code call sites and the runtime evidence attached so a person can approve the removal confidently. Agents are good at writing those pull requests. What they need is the evidence.

### 6. Keep the record

Every capability change, every approval and every exception should land in one place you can query: which services gained delete access this quarter, who approved it and whether an agent or a person made the change. Auditors already ask this under ordinary change-management controls. Nobody has passed a law that requires provenance for AI-written code, but the question "who let this happen?" doesn't need a new law.

## Try it today with a free tool

You don't need a platform purchase to start reviewing capabilities instead of lines. [Code Context Engine (CCE)](https://code-context-engine.github.io/) is a free CLI that does the static part of this post. It reads Go, Java, Python and JavaScript code and lists the cloud operations it calls (AWS, Azure, Google Cloud, Kubernetes and more), each with file and line evidence.

Install it with Homebrew and scan a repository:

```bash
brew tap stackgenhq/homebrew-stackgen
brew install stackgenhq/homebrew-stackgen/cce

cce --folder . --language AUTO --filter cloud --format json --output scan.json
```

Turn that inventory into a scoped draft policy, instead of letting an agent reach for a wildcard:

```bash
cce policy export scan.json --format aws-iam --provider AWS -o aws-iam.json
```

Then compare the base branch with the pull request, which is the capability diff from step 1:

```bash
cce diff main-scan.json pr-scan.json --fail-new
```

To run it on every pull request, add [cce-action](https://github.com/marketplace/actions/stackgen-cce-scan), the free GitHub Action. Create `.github/workflows/cloud-api-pr-review.yml`:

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

The action posts one sticky comment on each pull request listing the cloud operations it adds or removes, with file and line evidence. That is the summary a reviewer can say yes or no to in seconds. Start with `fail-new: false` so the team gets used to the comment, then turn blocking on once you trust it. The [step-by-step CCE primer](/blog/cce-primer-cloud-permissions-from-code-step-by-step/) walks through the rest, including Kubernetes RBAC and custom mappings for internal SDKs.

## Checklist

If agents are writing a meaningful share of your code:

- [ ] **Post a capability diff on every pull request** that touches code calling a cloud SDK or IaC.
- [ ] **Derive it statically from the code,** so the answer is the same every time.
- [ ] **Keep the stop list short:** new service, delete or admin, wildcard, sensitive data, cross-account.
- [ ] **Auto-approve everything else,** with the summary attached.
- [ ] **Name an owner for every stop,** and record the decision.
- [ ] **Tag agent-authored changes** from the signals you have, and document the gaps.
- [ ] **Answer access questions inside the agent's loop,** not only in CI.
- [ ] **Compare code, grants and runtime use** continuously, and open pull requests that remove the difference.

Code got cheap. The way to keep posture from degrading is not more reviewers. It is making each review small enough that one person can still say yes or no with confidence.
