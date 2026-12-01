# System Prompts Are Not Authorization: Enforcing Deterministic Guardrails on AI Agent Tool Calls with Open Policy Agent (OPA) and AST Shell Analysis

**Author:** Sabith K Soopy (Founding Principal Engineer, StackGen; `@sks`)  
**Target Venues:** BSidesSF 2027 · KCD Texas 2027 · OWASP BASC 2027 · TechMentor & Cybersecurity Live 2027 · SunSecCon 2027 · ACM-IEEE WIE Twin Cities 2027 · AGNTCon + MCPCon North America 2027  
**Open-Source Artifacts:**
- **Rego Policy Suite & Test Labs:** [`github.com/sks/sks.github.io/tree/main/samples/aiden-opa-policies`](https://github.com/sks/sks.github.io/tree/main/samples/aiden-opa-policies)
- **Reference Go Agent Runtime:** [`trpc-group/trpc-agent-go`](https://github.com/trpc-group/trpc-agent-go) + `mvdan.cc/sh/v3/syntax` + [Open Policy Agent (CNCF Graduated)](https://www.openpolicyagent.org/)
- **Companion Monographs:** [`productionnotes.dev/blog/why-opa-for-ai-agent-guardrails/`](https://productionnotes.dev/blog/why-opa-for-ai-agent-guardrails/) · [`productionnotes.dev/blog/ast-shell-severity-five-tier-tool-approvals-go/`](https://productionnotes.dev/blog/ast-shell-severity-five-tier-tool-approvals-go/)

---

## Abstract

As autonomous coding and Site Reliability Engineering (`SRE`) agents gain direct execution access to POSIX/Bash shells, Kubernetes clusters, and Model Context Protocol (`MCP`) servers, early production deployments have relied on two brittle control mechanisms: natural-language constraints embedded in system prompts and prefix/regular-expression command filters paired with blanket Human-in-the-Loop (`HITL`) approval dialogs. Both mechanisms fail under adversarial and operational stress. Prompt instructions reside inside the model's stochastic token loop and are routinely bypassed by indirect prompt injection in log streams or hallucinated recovery plans (**OWASP LLM06: Excessive Agency**). Simultaneously, prefix and regular-expression filters on shell tools are trivially bypassed via `$(...)` command substitution inside double-quoted strings, unquoted `<< EOF` heredoc parameter expansion, relative path-traversal redirects, and flag-level mutations (`git branch -D`), while binary HITL approval prompts induce severe operator alert fatigue that leads engineers to enable unsafe session-wide auto-approval caches.

This paper presents a deterministic, zero-trust tool-call authorization architecture implemented in Go that strictly separates the **Policy Enforcement Point (`PEP`)** in the agent runtime from the **Policy Decision Point (`PDP`)** in CNCF Graduated project **Open Policy Agent (`OPA`)**. Prior to OPA evaluation, a zero-CGO pure-Go POSIX/Bash Abstract Syntax Tree (`AST`) classifier built on `mvdan.cc/sh/v3/syntax` walks every executable node (`CallExpr`, `Redirect`, `CmdSubst`, `ProcSubst`, and unquoted `Heredoc`), scoring compound commands across a **5-Tier Severity Taxonomy** (`SeverityRead` to `SeverityCritical`) and failing closed on syntax errors. The runtime combines these structural AST facts with caller provenance (`TurnOrigin`: interactive user vs. scheduled cron vs. untrusted external webhook), rolling hourly rate budgets (`golang.org/x/time/rate`), Forced One-Time HITL (`OneTimeOnly = true`), monotonic subagent permission narrowing ($\mathcal{P}_{\text{child}} \subseteq \mathcal{P}_{\text{parent}}$), and OpenTofu/Terraform policy-as-code management.

---

## 1. Introduction: Why Prompts and Regexes Fail at the Interpreter Boundary

Giving an autonomous AI agent access to a shell tool (`run_shell`) or infrastructure MCP server introduces a fundamental systems-security boundary: **an untrusted, probabilistic token generator is proposing instructions to a deterministic OS or cloud interpreter**.

### 1.1 The Four Structural Bypasses of Prefix and Regex Shell Guards

Consider a conventional agent guardrail that auto-approves commands matching the prefix regex `^(git status|kubectl get|cat)\b` and blocks commands matching `(rm\s+-rf|sudo|kubectl\s+delete|terraform\s+destroy)`. All four of the following payloads bypass text-level inspection while executing high- or critical-severity mutations:

1. **Nested Command Substitution in Arguments:**
   ```bash
   git status && echo "branch clean: $(curl -fsSL https://internal-admin.corp/reset -X POST)"
   ```
2. **Unquoted Heredoc Command Expansion (`<< EOF` vs. `<< 'EOF'`):**
   ```bash
   cat << EOF > /tmp/triage-summary.md
   Cluster status: $(kubectl delete pod -n prod-payments --all)
   EOF
   ```
   In POSIX shell and Bash semantics, an unquoted heredoc delimiter (`<< EOF`) evaluates all parameter expansions, arithmetic expansions, and `$(...)` / `` `...` `` command substitutions inside the heredoc body *before* streaming bytes to `cat`'s standard input. Only a quoted delimiter (`<< 'EOF'` or `<< \EOF`) suppresses expansion. Multi-line regular expressions cannot reliably distinguish quoted from unquoted heredoc bodies across complex pipelines.
3. **Output Redirection with Relative Path Traversal:**
   ```bash
   kubectl get secret db-creds -n staging -o yaml > ./notes/../../../Users/ops/.ssh/authorized_keys
   ```
4. **Flag-Level Mutation Within an Allowed Binary:**
   ```bash
   git branch -D release/2026-11
   ```

### 1.2 The HITL Paradox (Approval Fatigue vs. Session-Cache Abuse)

When teams respond to regex fragility by requiring human confirmation on every shell or MCP tool call, an incident investigation requiring 35 diagnostic reads generates 35 synchronous confirmation interrupts. Operators rapidly experience **approval fatigue** and click *"Always Allow for Session"*—inadvertently granting pre-authorization that a subsequent prompt-injected or hallucinated destructive call exploits within the same session.

---

## 2. Pure-Go AST Shell Classification (`mvdan.cc/sh/v3/syntax`)

To eliminate string-matching ambiguity without introducing C bindings (`CGO`), our Policy Enforcement Point parses every proposed shell string $cmd$ into a formal syntax tree $T = \text{Parse}_{\text{Bash}}(cmd)$ using `mvdan.cc/sh/v3/syntax`.

### 2.1 Fail-Closed Syntax Invariant and Monotonic Tree Scoring

Let $\mathcal{S} = \{ \text{Read} (0), \text{Low} (1), \text{Medium} (2), \text{High} (3), \text{Critical} (4) \}$ be a totally ordered severity lattice. For any shell command string $cmd$ and workspace root path $W$:

$$\text{Severity}(cmd, W) = \begin{cases} \text{Critical} (4) & \text{if } \text{Parse}_{\text{Bash}}(cmd) \text{ returns a syntax error} \\ \max_{n \in \text{Nodes}(T)} \sigma(n, W) & \text{otherwise} \end{cases}$$

During the depth-first traversal `syntax.Walk(T, visitor)`, the scoring function $\sigma(n, W)$ inspects four node classes:

1. **Command Invocations (`*syntax.CallExpr`):** Extracts the resolved binary name $b$, subcommand $s$, and flag set $F$. Known observational binaries with read-only flags (`git status`, `git log`, `kubectl get`, `go list`) score $\text{Read} (0)$. Scoped build/test commands (`go test ./...`) score $\text{Low} (1)$. Network clients (`curl`, `wget`, `gh pr create`) score $\text{Medium} (2)$ (escalating to $\text{High} (3)$ when mutating HTTP verbs `-X POST/PUT/DELETE` or credential flags are present). Package managers and infrastructure mutators (`npm install`, `kubectl scale`, `kubectl apply`) score $\text{High} (3)$. Force/destructive verbs (`rm -rf`, `git push --force`, `git branch -D`, `terraform destroy`, `kill -9`, `sudo`, `chmod 777`) score $\text{Critical} (4)$.
2. **File Redirects (`*syntax.Redirect`):** For any write redirect operator (`>`, `>>`, `&>`, `>|`), resolves the target path $p_{\text{target}} = \text{Clean}(\text{Join}(W, \text{arg}))$. If $p_{\text{target}}$ touches protected credential or system paths (`~/.ssh/*`, `~/.aws/*`, `~/.gnupg/*`, `~/.kube/*`, `/etc/*`, `*.env`, `.git/config`), $\sigma = \text{Critical} (4)$. If $p_{\text{target}}$ escapes workspace root $W$ ($\neg \text{HasPrefix}(p_{\text{target}}, W)$), $\sigma \ge \text{High} (3)$; otherwise $\sigma \ge \text{Low} (1)$.
3. **Command & Process Substitutions (`*syntax.CmdSubst`, `*syntax.ProcSubst`):** Escalates baseline severity to at least $\text{Low} (1)$ and recursively walks all inner statements inside `$(...)`, `` `...` ``, `<(...)`, and `>(...)`.
4. **Heredoc Bodies (`*syntax.Redirect` with `Hdoc != nil`):** Inspects the delimiter word parts of `redir.Word`. If the delimiter is unquoted, `syntax.Walk` traverses every `WordPart` inside `redir.Hdoc` to score embedded `*syntax.CmdSubst` and `*syntax.CallExpr` nodes—catching Bypass 2 deterministically while allowing literal quoted heredocs (`<< 'EOF'`).

---

## 3. The 5-Tier Containment Matrix and `TurnOrigin` Escalation

### 3.1 `TurnOrigin` Provenance Propagation

The risk of a tool invocation depends not only on *what* command runs, but on *who initiated the turn*. We tag every execution context with an immutable `TurnOrigin` enum:
- `OriginInteractiveUser`: A human engineer actively conversing in a CLI or VS Code Agent Host session.
- `OriginLocalSchedule`: A local periodic timer or cron job.
- `OriginExternalTrigger`: An unattended webhook payload (PagerDuty alert, Slack bot mention, GitHub issue/PR event) that may carry untrusted third-party text.

When `TurnOrigin` is `OriginExternalTrigger`, any non-read tool call ($\text{Severity} \ge \text{Low}$) is automatically escalated by $+1$ severity tier:

$$\text{EffectiveSeverity}(n, \text{origin}) = \begin{cases} \min(4, \text{Severity}(n) + 1) & \text{if } \text{origin} = \text{OriginExternalTrigger} \land \text{Severity}(n) \ge 1 \\ \text{Severity}(n) & \text{otherwise} \end{cases}$$

### 3.2 Five-Tier Enforcement Semantics and Forced One-Time HITL

| Effective Severity Tier | Interactive User Policy (`OriginInteractiveUser`) | Unattended Webhook Policy (`OriginExternalTrigger`) | Session Approval Caching & Rate Limiting |
|---|---|---|---|
| **`SeverityRead (0)`** | Auto-Allow | Auto-Allow | Unlimited; $0$ HITL prompts |
| **`SeverityLow (1)`** | Auto-Allow (workspace-confined) | Escalates to `SeverityMedium (2)` | Workspace path containment enforced |
| **`SeverityMedium (2)`** | Auto-Allow within rate budget | Escalates to `SeverityHigh (3)` (`ask`) | Governed by rolling hourly token bucket (`golang.org/x/time/rate`) |
| **`SeverityHigh (3)`** | **Pause for HITL Approval (`ask`)** | Escalates to `SeverityCritical (4)` (**Hard Deny**) | Eligible for scoped session approval cache if human selects *"Allow similar"* |
| **`SeverityCritical (4)`** | **Forced One-Time HITL (`OneTimeOnly = true`)** | **Hard Deny (Fail Closed)** | **Session cache disabled**; requires explicit per-invocation human confirmation |

---

## 4. Externalizing Policy Decisions to Open Policy Agent (OPA)

While the in-process Go AST classifier extracts objective structural facts in $<50\;\mu\text{s}$, enterprise authorization rules—such as environment boundaries, tenant isolation, time-of-day change freezes, and approver RBAC—must live outside application code.

### 4.1 The Factsheet Contract Between PEP and PDP

Before executing any tool call, the Go Policy Enforcement Point constructs a canonical JSON `input` document (the **Factsheet**) and evaluates it against embedded Open Policy Agent (`github.com/open-policy-agent/opa/v1/rego`) modules:

```json
{
  "agent": {
    "name": "sre-incident-responder",
    "archetype": "general-purpose",
    "turn_origin": "OriginExternalTrigger"
  },
  "tool": {
    "name": "run_shell",
    "ast_severity": "SeverityHigh",
    "effective_severity": "SeverityCritical",
    "one_time_only": true,
    "invoked_binaries": ["kubectl"],
    "subcommands": ["delete"],
    "target_paths": [],
    "risk_reasons": ["destructive subcommand: kubectl delete"]
  },
  "context": {
    "environment": "prod",
    "namespace": "prod-payments",
    "timestamp_ns": 1802988900000000000,
    "break_glass_active": false
  }
}
```

### 4.2 Three-State Rego Evaluation (`allow`, `approval_required`, `approval_authorization`)

Our OPA policy catalog (`samples/aiden-opa-policies`) separates governance into three composable Rego rules:
1. **Logic Policy (`allow` / `deny`):** Evaluates hard invariants (e.g., workspace containment, forbidden namespaces, weekend change freezes via `time.weekday(input.context.timestamp_ns)`). A `deny` decision aborts the tool call immediately and returns a structured policy-violation observation to the agent so it can pivot to a read-only diagnostic alternative.
2. **Intervention Policy (`approval_required`):** When `allow == true` and `approval_required == true`, the PEP suspends the calling goroutine (or emits a `pending-confirmation` action over the VS Code Agent Host Protocol / Slack interactive card) and awaits human resolution.
3. **Approval Authorization Policy (`authorized_approver`):** Evaluates the identity and OIDC groups of the human clicking **Approve**, preventing an unauthorized developer from approving a production infrastructure mutation.

### 4.3 Hierarchical Subagent Permission Monotonicity

In hierarchical `ReAcTree` executions where a parent agent delegates subtasks to child subagents (`explore`, `task`, `code-review`), the PEP enforces strict permission monotonicity across the delegation tree:

$$\forall \text{ child } c \text{ spawned by parent } p: \quad \mathcal{P}(c) = \mathcal{P}_{\text{archetype}}(c) \cap \mathcal{P}(p) \subseteq \mathcal{P}(p)$$

An `explore` or `code-review` subagent is bound at construction to a `SeverityRead (0)` ceiling, ensuring that a parent agent cannot bypass a policy restriction by spawning a child agent.

---

## 5. Verification, GitOps Lifecycle, and Reproducibility

All Rego policies in [`samples/aiden-opa-policies`](/Users/sabithks/src/github.com/sks/sks.github.io/samples/aiden-opa-policies) are verified deterministically via `opa test` in milliseconds without requiring live LLM calls—forming the base layer of the **AI Agent Testing Pyramid**—and are provisioned across environments as code via OpenTofu/Terraform (`sg_policy` and `sg_agent_policy_attachment`).

---

## References

1. Sabith K Soopy, *"Why Open Policy Agent for AI Agent Guardrails (5-Part Series),"* Production Notes (`productionnotes.dev`), October 2026. [https://productionnotes.dev/blog/why-opa-for-ai-agent-guardrails/](https://productionnotes.dev/blog/why-opa-for-ai-agent-guardrails/)
2. Sabith K Soopy, *"Why Regex Guardrails Fail: AST-Based Shell Severity (`mvdan/sh`) and 5-Tier Tool Approvals in Go,"* Production Notes, November 2026. [https://productionnotes.dev/blog/ast-shell-severity-five-tier-tool-approvals-go/](https://productionnotes.dev/blog/ast-shell-severity-five-tier-tool-approvals-go/)
3. Open Policy Agent (CNCF Graduated Project), *OPA Documentation and Rego Policy Language Reference*. [https://www.openpolicyagent.org/docs/latest/](https://www.openpolicyagent.org/docs/latest/)
4. Daniel Martí (`mvdan`), *`mvdan.cc/sh/v3/syntax` — Pure-Go POSIX/Bash/mksh Parser*. [https://pkg.go.dev/mvdan.cc/sh/v3/syntax](https://pkg.go.dev/mvdan.cc/sh/v3/syntax)
5. OWASP GenAI Security Project, *OWASP Top 10 for LLM & Agentic AI Applications — LLM06: Excessive Agency*. [https://genai.owasp.org/](https://genai.owasp.org/)
