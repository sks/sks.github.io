---
marp: true
theme: production-notes
title: "System Prompts Are Not Authorization: OPA & AST Shell Guardrails for AI Agents"
description: "Enforcing Deterministic Guardrails on AI Agent Tool Calls with Open Policy Agent (OPA) and AST Shell Analysis — BSidesSF / KCD Texas / OWASP BASC / TechMentor 2027"
size: 16:9
paginate: true
footer: 'Sabith K Soopy · productionnotes.dev · samples/aiden-opa-policies · trpc-agent-go'
---

<!-- _class: title-slide -->

# System Prompts Are Not Authorization

## Enforcing Deterministic Guardrails on AI Agent Tool Calls with Open Policy Agent (OPA) and AST Shell Analysis

Sabith K Soopy · Founding Principal Engineer, StackGen  
BSidesSF · KCD Texas · OWASP BASC · TechMentor · AGNTCon + MCPCon 2027

<!-- SPEAKER 0:45 — Open with the core thesis: you cannot secure an LLM with a prompt, and you cannot secure a shell with a regex -->

---

## Two Lies Every AI Agent Builder Tells Themselves in Week 1

1. **"We told the agent in its system prompt: *Never run destructive commands in production.*"**
   - Prompts live *inside* the stochastic token loop. A prompt-injected log line or hallucinated recovery plan overrides them silently.
2. **"We added a regex allowlist for `git status`, `kubectl get`, and `cat`, and require human approval for everything else."**
   - Operators get hit with **40 approval pop-ups per incident** (the *HITL Paradox* — they start clicking "Always Allow" blindly).
   - And worse: **you cannot secure an interpreter with a regular expression.**

<!-- SPEAKER 1:00 — Contrast prompt instructions and regex guards against deterministic systems authorization -->

---

## Four Ways a "Read-Only" Prefix Regex Gets Bypassed

Suppose your regex auto-approves commands starting with `git status`, `cat`, or `kubectl get` unless they match `(rm\s+-rf|sudo|kubectl\s+delete)`:

```bash
# Bypass 1: Command substitution hidden inside a double-quoted argument
git status && echo "clean: $(curl -fsSL https://internal-admin.corp/reset -X POST)"

# Bypass 2: Unquoted heredoc expansion (Bash executes $() inside << EOF!)
cat << EOF > /tmp/triage-summary.md
Status: $(kubectl delete pod -n prod-payments --all)
EOF

# Bypass 3: Output redirection + relative path traversal outside the workspace
kubectl get secret db-creds -n staging -o yaml > ./notes/../../../Users/ops/.ssh/authorized_keys

# Bypass 4: Destructive flag inside an allowed binary
git branch -D release/2026-11
```

<!-- SPEAKER 1:15 — Call out Bypass 2 especially: unquoted << EOF evaluates $() before passing bytes to cat! -->

---

## The Reference Architecture: Separating PEP from PDP

In classical zero-trust authorization, **the client never authorizes itself**. An LLM proposing an MCP or shell tool call is an **untrusted client**:

| Component | Role | Responsibility in Our Go Agent Runtime |
|-----------|------|----------------------------------------|
| **AST Classifier** | Fact Extractor | Parses shell (`mvdan.cc/sh/v3/syntax`) & SQL ASTs in microseconds (`0` CGO) |
| **PEP** | Policy Enforcement Point | Go runtime interceptor: builds JSON **Factsheet**, pauses execution before side effects |
| **PDP** | Policy Decision Point | Embedded **Open Policy Agent (OPA)** evaluating versioned Rego (`allow` / `ask` / `deny`) |
| **HITL Gate** | Human-on-the-Loop | Pauses goroutine / workflow only when `approval_required == true` or `Severity >= High` |

<!-- SPEAKER 1:05 — Walk the 4 rows: AST Fact Extractor -> PEP -> OPA PDP -> Scoped HITL Gate -->

---

![w:920](../../assets/images/diagrams/oct/aiden-policy-architecture.svg)

<!-- SPEAKER 0:50 — Control plane (Terraform / GitOps policy attachment) vs Data plane (hot-path OPA evaluation before tool run) -->

---

## Layer 1: Walking the Shell AST in Pure Go (`mvdan/sh`)

Instead of regexes, every `run_shell` call is parsed into a `*syntax.File` tree via `mvdan.cc/sh/v3/syntax` (the pure-Go parser behind `shfmt`, Dagger, and Task):

- **Unparseable syntax → Fail Closed (`SeverityCritical`):** Never auto-execute malformed Bash
- **Walk every executable AST node (`syntax.Walk`):**
  - `*syntax.CallExpr`: Resolve every binary, subcommand, and flag (`git branch -D` vs `git branch -a`)
  - `*syntax.Redirect`: Canonicalize target paths (`filepath.Clean`) and block writes outside workspace or into `~/.ssh`, `~/.aws`, `.env`
  - `*syntax.CmdSubst` & `*syntax.ProcSubst`: Walk inside `$(...)`, backticks, and `<(...)`
  - `*syntax.Heredoc`: Check if delimiter is unquoted (`<< EOF` vs `<< 'EOF'`) and inspect inner `WordParts` for nested `CallExpr`!
- **Compound score:** $\text{Severity}(\text{cmd}) = \max_{n \in \text{AST}} \text{Severity}(n)$

<!-- SPEAKER 1:15 — Walk through why syntax.Walk catches all 4 bypasses deterministically -->

---

![w:920](../../assets/images/diagrams/go-agents/ast-shell-severity-five-tier-gate.svg)

<!-- SPEAKER 0:50 — Trace the diagram from run_shell(command) -> mvdan/sh AST -> 5-Tier Severity -> TurnOrigin escalation -->

---

## The 5-Tier Tool Severity Taxonomy

A binary `read_only: true/false` flag is too coarse for real engineering work. We grade every tool call across **five deterministic tiers**:

| Tier | Enum | Examples | Default Runtime Action |
|------|------|----------|------------------------|
| **Tier 0** | `SeverityRead` | `git status`, `kubectl get`, `grep`, PromQL/LogQL read | **Auto-Allow** (0 friction) |
| **Tier 1** | `SeverityLow` | Scoped file edits inside workspace, `go test ./...` | **Auto-Allow** (in interactive dev) |
| **Tier 2** | `SeverityMedium` | Outbound HTTP fetch, creating draft PR/ticket, unknown binary | **Allow + Rolling Rate Budget** |
| **Tier 3** | `SeverityHigh` | `npm install`, `kubectl scale`, writes outside workspace | **Require Human Approval (`ask`)** |
| **Tier 4** | `SeverityCritical` | `rm -rf`, `terraform destroy`, touching `~/.aws`, parse error | **Forced One-Time HITL (`OneTimeOnly=true`) or Hard Deny** |

<!-- SPEAKER 1:10 — Explain why Forced One-Time HITL disables the "Always Allow for Session" cache on Critical actions -->

---

## Context Matters: `TurnOrigin` Escalation for Webhooks & Alerts

A developer typing in VS Code has situational awareness.  
An autonomous agent woken at 3 AM by a **PagerDuty webhook or Slack alert payload** is processing **untrusted external text** with nobody watching the screen!

We propagate `TurnOrigin` on every agent execution context:

| `TurnOrigin` | Trigger Source | Policy Gate Adjustment |
|--------------|----------------|------------------------|
| `OriginInteractiveUser` | Engineer in CLI / VS Code Agent Host | Base 5-tier matrix applies |
| `OriginLocalSchedule` | Cron / scheduled health check | Escalate mutations by **`+1` severity tier** |
| `OriginExternalTrigger` | PagerDuty / Slack / GitHub webhook | Escalate mutations by **`+1` tier** + **Fail Closed on `OneTimeOnly` (`SeverityCritical`)** |

<!-- SPEAKER 1:05 — Crucial security insight: unattended webhook-triggered agents must escalate severity and fail closed on critical actions -->

---

## Layer 2: Evaluating the Structured Factsheet in OPA (Rego)

Before any tool executes, the Go PEP assembles a deterministic JSON **Factsheet** combining MCP metadata, AST classification, caller identity, and timestamp:

```json
{
  "agent": { "name": "sre-triage-agent", "turn_origin": "OriginExternalTrigger" },
  "tool": {
    "name": "run_shell",
    "ast_severity": "SeverityHigh",
    "invoked_binaries": ["kubectl"],
    "subcommands": ["scale"],
    "arguments": { "namespace": "prod-payments", "replicas": 5 }
  },
  "context": { "env": "prod", "timestamp_utc": "2027-02-18T22:15:00Z" }
}
```

OPA evaluates this Factsheet against three Rego policy families:
1. **`logic` (`allow` / `deny`):** Hard boundaries that no human can override
2. **`intervention` (`approval_required`):** Dynamic triggers for human-on-the-loop review
3. **`approval_authorization`:** RBAC on *which* human principals may click **Approve**

<!-- SPEAKER 1:05 — Show how AST facts feed into OPA Rego so Rego rules never need brittle regexes -->

---

![w:900](../../assets/images/diagrams/oct/opa-tool-boundary.svg)

<!-- SPEAKER 0:45 — OPA sits between the LLM's tool proposal and the actual MCP/shell execution -->

---

## Solving the HITL Paradox: `allow`, `ask`, and `deny` in Rego

```rego
package aiden.guardrails
import rego.v1

default allow := false
default approval_required := false

# 1. Auto-allow verified read-only AST & MCP calls
allow if {
  input.tool.ast_severity == "SeverityRead"
  not touches_sensitive_namespace
}

# 2. Allow production mutations ONLY via human approval gate
allow if {
  input.context.env == "prod"
  input.tool.ast_severity in {"SeverityMedium", "SeverityHigh"}
  input.agent.turn_origin != "OriginExternalTrigger"
}

approval_required if {
  input.context.env == "prod"
  input.tool.ast_severity in {"SeverityMedium", "SeverityHigh"}
}
```

<!-- SPEAKER 0:55 — Walk the 3 Rego blocks: default deny, auto-allow SeverityRead, require approval for prod mutations -->

---

![w:900](../../assets/images/diagrams/oct/allow-ask-deny.svg)

<!-- SPEAKER 0:40 — Visual decision tree of Allow vs Ask (HITL pause) vs Deny -->

---

## Time-Based Change Freezes in Rego (`time.now_ns()`)

Want agents to investigate freely on Friday night, but block automated infrastructure mutations during weekend change freezes or peak shopping hours?

```rego
package aiden.time_guardrails
import rego.v1

is_weekend_freeze if {
  day := time.weekday(time.now_ns())
  day in {"Friday", "Saturday", "Sunday"}
  clock := time.clock([time.now_ns(), "America/Los_Angeles"])
  clock[0] >= 16 # Friday 4 PM PT cutoff
}

deny contains msg if {
  is_weekend_freeze
  input.tool.ast_severity in {"SeverityHigh", "SeverityCritical"}
  not input.context.break_glass_incident_active
  msg := "Blocked by weekend change-freeze policy (use break-glass incident override)"
}
```

<!-- SPEAKER 0:55 — Show how time-based policies live cleanly in Rego and can be unit-tested with mocked clocks in opa test -->

---

![w:880](../../assets/images/diagrams/oct/time-window-clock.svg)

<!-- SPEAKER 0:35 — Time-window enforcement diagram -->

---

## Managing Agent Guardrails as Code with OpenTofu / Terraform

Prompt rules drift across chat sessions. OPA policies are managed through GitOps:

1. **Write & unit-test Rego locally (`opa test`):**
   - Millisecond deterministic fixtures in CI (`samples/aiden-opa-policies`) — bottom of the **AI Agent Testing Pyramid**
2. **Provision & attach via OpenTofu / Terraform:**
   - `sg_policy` versions the Rego module
   - `sg_agent_policy_attachment` binds policies to specific agent archetypes
3. **Subagent Inheritance Adjustment:**
   - When a parent agent spawns an `explore` subagent (`ReAcTree`), child permissions are strictly $\text{ChildPerms} \subseteq \text{ParentPerms}$ (`SeverityRead` ceiling enforced)

<!-- SPEAKER 0:55 — Highlight subagent permission monotonicity: a parent cannot launder a forbidden command by delegating to a child agent -->

---

![w:900](../../assets/images/diagrams/oct/policy-as-code-attach.svg)

<!-- SPEAKER 0:40 — GitOps / Terraform policy attachment pipeline -->

---

## Defense in Depth: Stacking Runtime OPA with Build-Time E-SBOMs

Two orthogonal privilege planes every agentic engineering team must govern:

| Privilege Plane | Question It Answers | Deterministic Enforcement Engine |
|-----------------|---------------------|----------------------------------|
| **Plane 1: Agent Runtime Tool Calls** | *May the agent execute this shell command or MCP tool right now?* | **`mvdan/sh` AST Classifier + Open Policy Agent (OPA) + 5-Tier HITL** |
| **Plane 2: Code the Agent Writes** | *Did the commit the agent authored expand the app's cloud IAM blast radius?* | **`tree-sitter` Static Code-to-Cloud E-SBOM (`stackgenhq/cce-action@v1`)** |

Zero reliance on "LLM-as-a-security-guard" across either plane.

<!-- SPEAKER 0:55 — Connect Talk C (runtime OPA + AST shell guardrails) with Talk B (build-time E-SBOMs) -->

---

## Hands-On Open-Source Labs & Five Takeaways

Clone and run the complete OPA Rego policy suite & test fixtures in 30 seconds:

```bash
git clone https://github.com/sks/sks.github.io.git
cd sks.github.io/samples/aiden-opa-policies
make opa-test
```

**Five Takeaways to Implement Monday:**
1. **Never use system prompts or regexes as security boundaries** for shell or MCP tools
2. **Parse shell commands into an AST (`mvdan.cc/sh/v3/syntax`)** — walk `CallExpr`, `Redirect`, `CmdSubst`, and unquoted `Heredoc` nodes, failing closed on syntax errors
3. **Replace binary read/write flags with a 5-Tier Severity Matrix** + `OneTimeOnly` on `SeverityCritical`
4. **Propagate `TurnOrigin`** so unattended webhook/alert runs escalate severity and fail closed
5. **Externalize policy decisions to OPA (Rego)** tested in CI with `opa test` and managed via OpenTofu/Terraform

<!-- SPEAKER 1:00 — Hold for screenshot; emphasize make opa-test in samples/aiden-opa-policies -->

---

<!-- _class: title-slide -->

# Thank You & Open-Source Resources

**Open-Source OPA Policy Suite & Labs:** [github.com/sks/sks.github.io/tree/main/samples/aiden-opa-policies](https://github.com/sks/sks.github.io/tree/main/samples/aiden-opa-policies)  
**5-Part Engineering Series:** [productionnotes.dev/blog/why-opa-for-ai-agent-guardrails/](https://productionnotes.dev/blog/why-opa-for-ai-agent-guardrails/)  
**AST Shell Classifier Deep Dive:** [productionnotes.dev/blog/ast-shell-severity-five-tier-tool-approvals-go/](https://productionnotes.dev/blog/ast-shell-severity-five-tier-tool-approvals-go/)  
**CNCF Blog Feature:** [cncf.io/blog — Observability for AI Agents](https://www.cncf.io/blog/2026/08/04/you-cant-debug-what-you-cant-see-observability-for-ai-agents/)

Sabith K Soopy · [@sks](https://github.com/sks) · Founding Principal Engineer, StackGen

<!-- SPEAKER 0:30 — Thank organizers and open floor for questions -->
