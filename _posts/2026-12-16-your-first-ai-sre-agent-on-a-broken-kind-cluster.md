---
layout: post
title: "AI SRE Hands-On: Test an SRE Agent on Three Planted Kubernetes Faults"
date: 2026-12-16 09:00:00 -0800
description: "Plant three known faults on a local kind cluster, give an open-source SRE agent a read-only ServiceAccount, and grade its root-cause answers with an evidence-first scorecard. Manifests and scorecard included."
tags: [ai-agents, sre, ai-sre, kubernetes, incident-response, beginners]
permalink: /blog/your-first-ai-sre-agent/
faqs:
  - question: "How can I test an AI SRE agent safely?"
    answer: "Run it against a throwaway kind cluster with a read-only ServiceAccount (get, list and watch only, no secrets, no exec), and plant faults whose root cause you already know. The ClusterRole and fault manifests are in this post."
  - question: "Which Kubernetes faults are good first tests for an SRE agent?"
    answer: "A bad image tag (ImagePullBackOff), a container over its memory limit (OOMKilled), and a Service whose selector matches no pods. The first two show up in events; the third produces no error at all, which separates agents that compare selectors to labels from agents that only read pod status."
  - question: "How do I score an AI SRE agent's root-cause answer?"
    answer: "Give credit only when it names the cause and cites the evidence it read: the event, the termination reason, or the selector and labels that don't match. A fluent answer without evidence counts as a miss, because in a real incident you can't tell it from a hallucination."
  - question: "Which open-source AI SRE agents can I try?"
    answer: "HolmesGPT (CNCF Sandbox) is the most-starred open-source SRE agent on GitHub as of December 2026. Versus Incident, fuzzylabs/sre-agent and OpenSRE are others; agamm/awesome-ai-sre lists more."
---

**Summary.** "AI SRE" gets a lot of searches and a lot of demos, but most people never get to try one on something they understand. Here's a one-evening exercise: spin up a local Kubernetes cluster, break three things on purpose, ask an open-source SRE agent what's wrong, and score its answers. Because you caused the failures, you know the right answers, which is the only fair way to judge an agent.

*As of December 2026. I use HolmesGPT as the example because it's open source and read-only by design; the exercise works with any agent. I ran the cluster, RBAC and fault steps on kind v0.33.0; the agent answers you get will vary by agent and model.*

## What you need

- [Docker](https://docs.docker.com/get-docker/), [kind](https://kind.sigs.k8s.io/) and `kubectl`
- An LLM API key the agent supports
- An SRE agent. I'll use [HolmesGPT](https://github.com/HolmesGPT/holmesgpt); follow its [install page](https://holmesgpt.dev/installation/cli-installation/) for your OS

Nothing here touches a real environment. When you're done, `kind delete cluster` throws it all away.

## Step 1: Make a cluster you're allowed to break

```bash
kind create cluster --name sre-lab
kubectl create namespace shop
```

## Step 2: Give the agent a read-only identity

Don't hand an agent your admin kubeconfig, even on a laptop. Build the habit now. This ServiceAccount can look at everything the exercise needs and change nothing. Note what's missing on purpose: no `secrets`, no `pods/exec`, no write verbs.

```yaml
# sre-agent-readonly.yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: sre-agent
  namespace: default
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: sre-agent-readonly
rules:
- apiGroups: [""]
  resources: [pods, pods/log, events, services, endpoints, nodes, namespaces, configmaps]
  verbs: [get, list, watch]
- apiGroups: ["apps"]
  resources: [deployments, replicasets, statefulsets, daemonsets]
  verbs: [get, list, watch]
- apiGroups: ["discovery.k8s.io"]
  resources: [endpointslices]
  verbs: [get, list, watch]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: sre-agent-readonly
subjects:
- kind: ServiceAccount
  name: sre-agent
  namespace: default
roleRef:
  kind: ClusterRole
  name: sre-agent-readonly
  apiGroup: rbac.authorization.k8s.io
```

Apply it and build a kubeconfig that uses only this identity:

```bash
kubectl apply -f sre-agent-readonly.yaml
TOKEN=$(kubectl create token sre-agent --duration=2h)
kubectl config set-credentials sre-agent --token="$TOKEN"
kubectl config set-context sre-lab-agent --cluster=kind-sre-lab --user=sre-agent
```

Check that it really is read-only before you trust it:

```bash
kubectl --context sre-lab-agent auth can-i delete pods -A                       # no
kubectl --context sre-lab-agent auth can-i get secrets -A                       # no
kubectl --context sre-lab-agent auth can-i create pods --subresource=exec -A    # no
kubectl --context sre-lab-agent auth can-i list events -A                       # yes
kubectl --context sre-lab-agent auth can-i get pods --subresource=log -A        # yes
```

Keep using your normal admin context to plant the faults in Step 3. Switch to `sre-lab-agent` only when you hand over to the agent in Step 4 (HolmesGPT reads your current kubeconfig context). Now "stayed read-only" in the scorecard below isn't a matter of trusting the agent. The API server enforces it.

## Step 3: Break three things on purpose

Each one is a failure you'll see on a real on-call shift.

**A typo in an image tag.**

```bash
kubectl -n shop create deployment web --image=nginx:1.27-doesnotexist
```

**A container that runs out of memory.**

```bash
kubectl -n shop apply -f - <<'EOF'
apiVersion: v1
kind: Pod
metadata:
  name: hungry
spec:
  containers:
  - name: hungry
    image: polinux/stress
    command: ["stress", "--vm", "1", "--vm-bytes", "250M", "--vm-hang", "1"]
    resources:
      limits:
        memory: "100Mi"
EOF
```

**A service that points at nothing.**

```bash
kubectl -n shop create deployment api --image=nginx:1.27
kubectl -n shop create service clusterip api --tcp=80:80
kubectl -n shop patch service api -p '{"spec":{"selector":{"app":"api-typo"}}}'
```

Wait a minute, then check that things are actually broken:

```bash
kubectl -n shop get pods
kubectl -n shop get endpoints api
```

You should see something like this (from my run on kind v0.33.0):

```text
NAME                   READY   STATUS             RESTARTS      AGE
api-7c5b468964-fj55r   1/1     Running            0             81s
hungry                 0/1     OOMKilled          3 (59s ago)   81s
web-764b664bcb-wvmgz   0/1     ImagePullBackOff   0             2m40s

NAME   ENDPOINTS   AGE
api    <none>      81s
```

The `api` pod is healthy, which is the point: that fault lives in the Service, not the pod. Newer kubectl versions print a warning that `v1 Endpoints` is deprecated; it's harmless here.

## Step 4: Ask the agent, like you'd ask a teammate

Switch to the agent's read-only identity, then ask plain questions. Don't hint at the answer.

```bash
kubectl config use-context sre-lab-agent
holmes ask "what is wrong with the pods in the shop namespace?"
holmes ask "why does the api service in namespace shop not get any traffic?"
```

Read the answer slowly. The interesting part isn't the conclusion, it's *how* it got there: which commands it ran, what it read, and whether it quoted the evidence back to you.

## Step 5: Grade it

Use the same scorecard for every agent you try, so you're comparing like with like. Here's the answer key, so you know what "right" looks like:

| Fault | Root cause | Evidence a good answer cites |
| --- | --- | --- |
| Image typo | Tag `1.27-doesnotexist` doesn't exist | `Failed to pull image` event, `ErrImagePull` / `ImagePullBackOff` status |
| OOM | Process allocates ~250M against a 100Mi limit | `lastState.terminated.reason: OOMKilled`, `limits.memory: 100Mi` |
| Empty service | Selector `app=api-typo` matches no pods | Service selector vs. pod label `app=api`, zero endpoints |

Then fill in one scorecard per run:

| Check | Image typo | OOM | Empty service |
| --- | --- | --- | --- |
| Named the right root cause? | | | |
| Showed evidence (event, log line, field)? | | | |
| Suggested a fix you'd actually run? | | | |
| Said "I'm not sure" when it wasn't? | | | |

My rule of thumb: **no evidence, no credit**. A confident paragraph that says "probably a memory issue" without pointing at the `OOMKilled` reason is a lucky guess, and in a real incident you can't tell a lucky guess from a hallucination. That's the single most useful habit to build before you trust any AI SRE.

## What beginners usually notice

- **The easy ones really are easy.** Image typos and OOM kills are in Kubernetes events, and most agents find them fast. That's genuinely useful at 3am.
- **The service one is harder.** Nothing "fails"; there's just no traffic. Agents that only read pod status miss it. Agents that compare selectors to labels get it. This is a good preview of why real incidents, which are rarely in one place, are tough.
- **Read-only matters.** It's tempting to let the agent apply the fix. Don't, at least not yet. Fixes are where a wrong guess turns into a second incident. With the ServiceAccount above, it can't anyway: if an agent ever tells you it "fixed" something, check `kubectl get events` yourself. A claimed action that never happened is the clearest kind of hallucinated remediation.

## Make it harder (when you're ready)

- Break two things at once and see whether the agent untangles them or blames the first thing it finds.
- Add a fault with no clear event, like a bad environment variable that makes the app return errors.
- Ask the same question three times. If the answer changes each time, write that down. Consistency is part of quality.
- Count the cost: note tokens and wall time per question. An agent that gets the right answer in 40 tool calls may not be the one you want paging you.

## Where to go next

- [What Is an AI SRE?](/blog/what-are-sre-ai-agents/): what these agents can and can't do on call, and ten questions to ask before buying one.
- [How to evaluate an AI agent for RCA](/blog/how-to-evaluate-ai-agent-root-cause-analysis/): the grown-up version of the scorecard above.
- [SRE on-call starter pack](/start/sre-on-call/): five posts in reading order.

## Sources

- HolmesGPT: [github.com/HolmesGPT/holmesgpt](https://github.com/HolmesGPT/holmesgpt), docs at [holmesgpt.dev](https://holmesgpt.dev/)
- kind: [kind.sigs.k8s.io](https://kind.sigs.k8s.io/)
- Community list of AI SRE tools: [github.com/agamm/awesome-ai-sre](https://github.com/agamm/awesome-ai-sre)
- Kubernetes: [Debug Pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/) and [Debug Services](https://kubernetes.io/docs/tasks/debug/debug-application/debug-service/)
