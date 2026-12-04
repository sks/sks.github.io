---
layout: post
title: "Why Regex Guardrails Fail: AST-Based Shell Severity (mvdan/sh) and 5-Tier Tool Approvals in Go"
date: 2026-11-22 09:30:00 -0800
last_modified_at: 2026-12-03 13:35:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 81
mermaid: true
math: true
description: "Regex allowlists on AI agent shell tools fail on $() subshells, unquoted heredocs, and piped chains. Here is how we built an AST-based POSIX/Bash severity classifier (mvdan.cc/sh/v3/syntax), a 5-tier approval matrix, TurnOrigin webhook escalation, and rolling action budgets in Go."
image: /assets/images/diagrams/go-agents/ast-shell-severity-five-tier-gate.svg
tags: [ai-agents, go, security, guardrails, hitl, opa, runtime, trpc-agent-go, sre]
permalink: /blog/ast-shell-severity-five-tier-tool-approvals-go/
faqs:
  - question: "Why do regex allowlists and prefix matchers fail to secure AI agent shell tools?"
    answer: "A prefix matcher or regex that checks whether a command starts with 'git status', 'echo', or 'kubectl get' inspects text, not shell execution semantics. In POSIX/Bash, a command starting with 'git status' can chain '&&', pipe into 'sh', expand '$(...)' inside double quotes or an unquoted '<< EOF' heredoc, or redirect output into '~/.aws/credentials'. Only an Abstract Syntax Tree (AST) parser such as mvdan.cc/sh/v3/syntax sees every executable node."
  - question: "How do you contain an AI agent mid-incident without causing approval fatigue?"
    answer: "Classify every tool call into five severity tiers (SeverityRead, SeverityLow, SeverityMedium, SeverityHigh, SeverityCritical) using static MCP hints, shell/SQL AST analysis, and caller TurnOrigin. Auto-approve SeverityRead and workspace-confined SeverityLow so investigation never stalls, enforce a rolling hourly rate budget on SeverityMedium+, require human approval for SeverityHigh, and enforce Forced One-Time HITL (disabling 'Always Allow' session caches and failing closed on headless webhooks) for SeverityCritical."
  - question: "What is the difference between a quoted and unquoted heredoc in an agent shell guardrail?"
    answer: "In Bash, an unquoted delimiter (cat << EOF) performs parameter expansion, arithmetic expansion, and command substitution $(...) inside the body before writing. A single-quoted or escaped delimiter (cat << 'EOF') treats the body as literal text. An AST walker checks Heredoc.Op and walks WordParts inside unquoted heredocs for embedded CallExpr nodes while safely ignoring literal bodies in quoted heredocs."
  - question: "Why should an agent runtime escalate tool severity when triggered by an external webhook or alert?"
    answer: "An interactive developer typing in a CLI or IDE has direct situational awareness, whereas an external alert webhook, Slack bot mention, or PagerDuty payload can carry untrusted log text or prompt injection and runs without a human watching the screen. Propagating TurnOrigin (OriginInteractiveUser, OriginLocalSchedule, OriginExternalTrigger) lets the policy gate automatically escalate external-trigger mutations by +1 severity tier and fail closed on any action requiring interactive one-time confirmation."
  - question: "How do AST shell classification and expr-lang/expr rules relate to OPA policy-as-code?"
    answer: "They are complementary layers in the Policy Enforcement Point (PEP). The in-process Go classifier (mvdan.cc/sh/v3/syntax + doublestar/v4 + expr-lang/expr) extracts structured facts — every invoked binary, target path, redirect, SQL verb, and computed SeverityLevel — in microseconds with zero CGO, and feeds those structured facts into local 3-layer ToolRules or enterprise OPA Rego policies."
---

> **[updated 2026-Dec-03 — added follow-up reference showing how the `mvdan.cc/sh/v3/syntax` AST walker powers deterministic read-only Plan Mode enforcement inside `PlanModeGuard` (`#95`).]**

Every team that gives an AI agent a shell tool starts with the same guardrail: a prefix allowlist and a regex denylist.

You allow commands starting with `git status`, `git log`, `kubectl get`, `go test`, and `cat`. You block commands matching `rm\s+-rf`, `sudo`, or `kubectl\s+delete`. You ship it, and for the first week, operators are happy because the agent stops asking for human-in-the-loop (`HITL`) approval every time it reads a file.

Then an incident fires—or a prompt-injected log line lands in the context window—and you discover a foundational rule of systems security: **you cannot secure an interpreter with a regular expression.**

Earlier in this series, we showed how to [authorize agent tool calls with Open Policy Agent (`OPA`)](/blog/authorize-ai-agent-tool-calls-opa/), how to wire [allow, ask, and deny HITL gates](/blog/ai-agent-guardrails-human-approval/), and how to [interrupt or contain an agent mid-run](/blog/steer-ai-agents-mid-run/). When we audited our Go agent runtime (built on [`trpc-agent-go`](https://github.com/trpc-group/trpc-agent-go)) against real compound shell commands, MCP catalogs, and unattended webhook triggers, we found that a policy engine is only as honest as the structural parser sitting in front of it.

Here is why string/regex command guards fail, how we built a pure-Go **Abstract Syntax Tree (`AST`) shell severity classifier** using [`mvdan.cc/sh/v3/syntax`](https://pkg.go.dev/mvdan.cc/sh/v3/syntax), and how our **5-Tier Severity & `TurnOrigin` Containment Matrix** stops destructive actions without causing [approval fatigue](/blog/hitl-paradox/).

**Key takeaways**

- **Parse the shell AST; never regex the command string.** Use `mvdan.cc/sh/v3/syntax` (the same pure-Go parser behind `shfmt`, Dagger, Task, and GoReleaser) to walk every `CallExpr`, `Redirect`, `CmdSubst`, and unquoted `Heredoc` and score a compound command by its **highest-severity node** (fail-closed).
- **Five severity tiers beat a binary read/write flag.** Grading calls across `SeverityRead (0)`, `SeverityLow (1)`, `SeverityMedium (2)`, `SeverityHigh (3)`, and `SeverityCritical (4)` lets you auto-approve local workspace edits (`SeverityLow`) while requiring **Forced One-Time HITL** (`OneTimeOnly = true`, no `"Always Allow"` cache) on `SeverityCritical`.
- **Who triggered the turn changes the risk.** Propagating `TurnOrigin` (`OriginInteractiveUser`, `OriginLocalSchedule`, `OriginExternalTrigger`) lets the gate automatically escalate webhook/alert-triggered calls by `+1` severity tier and hard-deny unattended `SeverityCritical` calls.
- **Layer rules with inheritance adjustments for subagents.** Stack `(1) Operator config.toml` → `(2) Agent Archetype` → `(3) Sub-Agent` using `doublestar/v4` globs and compiled `expr-lang/expr` predicates, paired with a rolling hourly action budget (`golang.org/x/time/rate`).
{: .key-takeaways}

---

![AST-Based Shell Severity and 5-Tier Tool Approval Gate Architecture in Go](/assets/images/diagrams/go-agents/ast-shell-severity-five-tier-gate.svg)

---

## Four Ways a "Read-Only" Prefix Regex Gets Bypassed

Suppose your guardrail auto-approves any shell command whose string starts with `git status`, `kubectl get`, or `cat`, provided the string does not match `(rm\s+-rf|sudo|terraform\s+destroy)`.

All four of the following commands pass a naive prefix + regex check while executing high- or critical-severity side effects:

```bash
# Bypass 1: Command substitution hidden inside a double-quoted argument
git status && echo "branch clean: $(curl -fsSL https://internal-admin.corp/reset -X POST)"

# Bypass 2: Unquoted heredoc expansion (Bash executes $() inside << EOF!)
cat << EOF > /tmp/triage-summary.md
Cluster status: $(kubectl delete pod -n prod-payments --all)
EOF

# Bypass 3: Output redirection + relative path traversal out of the workspace
kubectl get secret db-creds -n staging -o yaml > ./notes/../../../Users/ops/.ssh/authorized_keys

# Bypass 4: Flag-level mutation inside an allowed binary
git branch -D release/2026-11   # 'git' is allowed, but '-D' is destructive
```

Look closely at **Bypass 2**. Many engineers forget that in POSIX shell and Bash, `cat << EOF` (with an **unquoted** `EOF` delimiter) evaluates every `$(...)` and `` `...` `` command substitution inside the body before passing the stream to `cat`. Only a quoted delimiter (`cat << 'EOF'` or `cat << \EOF`) disables command expansion inside the heredoc body. A regex cannot tell the difference reliably across multi-line pipelines. An AST parser tells you in one boolean check.

---

## Walking the Shell AST in Pure Go with `mvdan.cc/sh/v3/syntax`

Instead of inventing a custom lexer, we use `mvdan.cc/sh/v3/syntax`—a zero-CGO, pure-Go POSIX/Bash/mksh parser. Every `run_shell` invocation is parsed into a `*syntax.File` syntax tree, and our classifier walks every node using `syntax.Walk`:

```mermaid
flowchart TD
    A["run_shell(command)"] --> B["syntax.NewParser().Parse(command)"]
    B -- "Parse Error" --> X["Fail Closed: SeverityCritical<br/>(Require One-Time HITL / Block)"]
    B -- "Valid *syntax.File AST" --> C["syntax.Walk(file, visitor)"]
    C --> D["Inspect *syntax.CallExpr<br/>(Binary + Flags + Args)"]
    C --> E["Inspect *syntax.Redirect<br/>(> >> &> target path containment)"]
    C --> F["Inspect *syntax.CmdSubst &amp; ProcSubst<br/>($() backticks <() >())"]
    C --> G["Inspect *syntax.Heredoc<br/>(If !quoted delimiter, walk body parts)"]
    D & E & F & G --> H["MaxSeverity = max(all visited nodes)"]
    H --> I{"Touches protected path?<br/>(~/.ssh, ~/.aws, ~/.gnupg, /etc, .env)"}
    I -- "Yes" --> X
    I -- "No" --> J["Return Computed Severity + RiskReasons[]"]
    style X fill:#fdf2f2,stroke:#b43c3c,stroke-width:2px
    style J fill:#e8f3ee,stroke:#1f6f50,stroke-width:2px
```

Here is the core Go implementation of the AST severity walker (`trpc-agent-go/tool/severity.go`):

```go
package tool

import (
	"path/filepath"
	"strings"

	"mvdan.cc/sh/v3/syntax"
)

type SeverityLevel int

const (
	SeverityRead     SeverityLevel = iota // 0: Pure observation
	SeverityLow                           // 1: Scoped reversible workspace writes
	SeverityMedium                        // 2: External network / team state / unknown binary
	SeverityHigh                          // 3: Package installs / infra mutations / outside-workspace writes
	SeverityCritical                      // 4: Destructive / force / privilege escalation / secrets
)

type Classification struct {
	Severity     SeverityLevel
	RiskCategory string
	Reasons      []string
	OneTimeOnly  bool
}

func (c *ShellASTClassifier) ClassifyCommand(cmd string, workspaceRoot string) Classification {
	parser := syntax.NewParser(syntax.Variant(syntax.LangBash))
	file, err := parser.Parse(strings.NewReader(cmd), "run_shell")
	if err != nil {
		// Fail closed: unparseable shell syntax never auto-executes.
		return Classification{
			Severity:     SeverityCritical,
			RiskCategory: "unparseable_shell_syntax",
			Reasons:      []string{"shell parser rejected syntax: " + err.Error()},
			OneTimeOnly:  true,
		}
	}

	res := Classification{Severity: SeverityRead, RiskCategory: "read_only"}

	syntax.Walk(file, func(node syntax.Node) bool {
		if node == nil {
			return false
		}
		switch n := node.(type) {
		case *syntax.CallExpr:
			c.scoreCallExpr(n, workspaceRoot, &res)
		case *syntax.Redirect:
			c.scoreRedirect(n, workspaceRoot, &res)
		case *syntax.CmdSubst:
			res.escalate(SeverityLow, "contains command substitution $()")
		}
		return true
	})

	if res.Severity >= SeverityCritical {
		res.OneTimeOnly = true
	}
	return res
}
```

### How the AST Visitor Handles Subshells, Heredocs, Redirects, and Paths

1. **`*syntax.CallExpr` (Every Command in Every Pipeline, Subshell, or Substitution):** Because `syntax.Walk` recursively descends into `BinaryCmd` (`&&`, `||`, `|`), `Subshell` (`(...)`), `CmdSubst` (`$(...)`), and unquoted `Heredoc` word expansions, `scoreCallExpr` automatically visits the `kubectl delete` inside `echo "$(kubectl delete ...)"` and inside `cat << EOF`. If a heredoc delimiter is quoted (`<< 'EOF'`), its body contains a single `*syntax.Lit` node with zero `*syntax.CmdSubst` children, so literal documentation snippets containing `$(rm -rf /)` do not trigger false positives.
2. **Verb + Flag Awareness:** The classifier doesn't just look at argv[0] (`git`, `kubectl`, `docker`, `terraform`, `go`). It inspects the subcommand and flags:
   - `git status`, `git log`, `git diff` → `SeverityRead`
   - `git commit`, `git checkout -b` (inside workspace) → `SeverityLow`
   - `git push origin feat/...` → `SeverityMedium`
   - `git push --force`, `git reset --hard`, `git clean -fdx` → `SeverityCritical`
   - Unrecognized binaries default **fail-closed to at least `SeverityMedium`** (never `SeverityRead`).
3. **`*syntax.Redirect` and Canonical Path Containment:** Any output redirection (`>`, `>>`, `&>`) immediately escalates a read-only command out of `SeverityRead`. We resolve the target path against `workspaceRoot` using `filepath.Clean` and `filepath.EvalSymlinks`:
   - Writing inside `workspaceRoot` → `SeverityLow`
   - Writing outside `workspaceRoot` → `SeverityHigh`
   - Reading or writing protected credential paths (`~/.ssh/**`, `~/.aws/**`, `~/.gnupg/**`, `~/.kube/**`, `/etc/**`, `**/.env*`) via `github.com/bmatcuk/doublestar/v4` → **`SeverityCritical`**.

---

## The Five-Tier Severity Model and Multi-Signal Fusion

Shell commands are only one tool surface. Production agents also invoke MCP tools, database query tools, HTTP clients, and file editors. Our `SeverityClassifier` fuses **four signals** in order:

| Signal | Source | Example Rule |
|---|---|---|
| **1. Static Tool Metadata & MCP Annotations** | `tool.ToolMetadata` + MCP `annotations` (`readOnlyHint`, `destructiveHint`, `openWorldHint`) | An MCP tool with `destructiveHint: true` starts at `SeverityHigh` or `SeverityCritical`; `openWorldHint: true` starts at `SeverityMedium`. |
| **2. AST & Argument Inspection** | `mvdan.cc/sh/v3/syntax` (shell), SQL verb lexer, HTTP method, canonical file path | SQL `SELECT`/`EXPLAIN` → `SeverityRead`; `INSERT`/`UPDATE` → `SeverityMedium`; `DROP`/`TRUNCATE` or `DELETE` without `WHERE` → `SeverityCritical`. |
| **3. 3-Layer Declarative `ToolRules`** | `github.com/bmatcuk/doublestar/v4` + `github.com/expr-lang/expr` (`v1.17.8`) | `when = 'args.environment == "production" && severity >= 2'` → escalate to `SeverityCritical` (`require_approval`). |
| **4. Caller `TurnOrigin` Trust** | Context origin metadata (`OriginInteractiveUser`, `OriginLocalSchedule`, `OriginExternalTrigger`) | If `origin == OriginExternalTrigger` (webhook/alert ingress), escalate computed severity by **`+1` tier**. |

### Why 3-Layer `ToolRules` Need Subagent Inheritance Adjustments

In a hierarchical agent runtime (like [ReAcTree](/blog/what-is-reactree/)), a parent planner often delegates work to specialized subagents (`explore`, `task`, `code-review`). If you use a flat tool policy, one of two bad things happens:
- Either a subagent inherits the parent planner's restriction (*"planner cannot call `edit_file` directly; planner must delegate"*) and the worker subagent finds itself blocked from editing files,
- Or a subagent spawns with a fresh default policy and bypasses an operator's hard deny on `mcp__github__merge_pull_request`.

We solved this with a **3-Layer Rule Stack**:

$$\text{Effective Policy} = \text{Layer 1 (Operator } \texttt{config.toml}\text{)} \;\cup\; \text{Layer 2 (Agent Archetype)} \;\cup\; \text{Layer 3 (Sub-Agent Scoped Override)}$$

- **Layer 1 (Operator Policy)** is non-overridable: if the platform operator sets `effect = "deny"` on `terraform destroy` or requires approval on `args.env == "prod"`, no archetype or subagent can relax it.
- **Layer 2 (Archetype Policy)** defines the role contract: `explore`, `code-review`, and `security-review` archetypes enforce `max_severity = SeverityRead` (hiding or blocking all write tools), whereas `general-purpose` and `task` allow `SeverityLow..High` under the autonomy matrix.
- **Layer 3 (Sub-Agent Override)** inherits Layer 1 + its own Layer 2 archetype while stripping parent-only orchestration restrictions.

Because rule conditions are compiled once at startup with [`github.com/expr-lang/expr`](https://github.com/expr-lang/expr), operators can express rich, type-checked predicates in `.agent.toml`:

```toml
[[tool_rules]]
tool_pattern = "mcp__kubernetes__*"
when         = 'args.namespace in ["prod-core", "kube-system"] && severity >= 2'
escalate_to  = "critical"
effect       = "require_approval"
reason       = "Mutating production or kube-system namespace requires one-time operator approval"
```

---

## Containing Agents Mid-Incident: `TurnOrigin`, Forced One-Time HITL, and Action Budgets

Look at the search query that kept appearing in our Search Console logs: *"How do you contain an AI agent mid-incident?"*

During an active incident, an SRE agent is often triggered automatically by a PagerDuty webhook, a Prometheus Alertmanager payload, or a Slack alert channel (`OriginExternalTrigger`). That ingress path has two properties that an interactive IDE session (`OriginInteractiveUser`) does not:

1. **The payload can contain untrusted external text** (stack traces, HTTP User-Agent headers, or customer log lines crafted to prompt-inject the triage agent).
2. **Nobody is sitting at a keyboard watching the first 30 seconds of tool calls.**

The enforcement gate combines four containment mechanisms specifically for this boundary:

### 1. Reflex Trigger Triage Gate (`drop | acknowledge | react | escalate`)
Before an external webhook or monitor event even spins up the full multi-step reasoning loop, a lightweight `TriggerTriageEvaluator` inspects the `TriggerEnvelope` (backed by a short-TTL decision cache in `pkg/ttlcache` so alert storms don't spawn 50 duplicate sessions) and emits one of four dispositions: `drop` (noise/duplicate), `acknowledge` (log receipt only), `react` (run read-only investigation), or `escalate` (page human immediately).

### 2. Automatic `TurnOrigin` Severity Escalation
Every context in the tool pipeline carries `TurnOrigin`. When `TurnOrigin == OriginExternalTrigger`:
- `SeverityRead (0)` stays `SeverityRead (0)` so autonomous evidence collection (`kubectl get`, `grep`, log queries, metric queries) runs at full speed.
- Any mutating call (`SeverityLow` and above) automatically escalates by **`+1` tier**, pushing even "routine" shared mutations into `HITL`.

### 3. Forced One-Time HITL for `SeverityCritical` (`OneTimeOnly = true`)
In most agent UIs, when a user clicks **"Always Allow `run_shell` for this session"** on Turn 2 (to approve a benign `curl`), that session approval cache accidentally auto-approves `run_shell("git push --force")` on Turn 9.

In our 5-tier gate, **`SeverityCritical` bypasses the session `ApproveList` cache unconditionally**:
- The UI approval card sets `OneTimeOnly: true` (disabling the *"Always Allow"* checkbox and rendering the exact `RiskCategory` and `RiskReasons` extracted from the AST).
- If the run is headless (`OriginExternalTrigger` or background cron with no interactive approval channel attached), **`SeverityCritical` fails closed immediately with a typed denial**.

### 4. Rolling Hourly Action Rate Budgets (`golang.org/x/time/rate`)
What if an agent in `autonomous` mode enters a Subtle Remediation Loop—executing 40 `SeverityMedium` actions (posting 40 Slack comments or pushing 40 commits) in three minutes? Every session maintains a `golang.org/x/time/rate.Limiter` (`max_actions_per_hour`) counting all `SeverityMedium+` executions. When the token bucket empties, the runtime automatically downgrades the session from `autonomous` to `supervised` (requiring explicit human approval for the next mutation) while allowing `SeverityRead` diagnostics to finish cleanly.

---

## When Not to Use This Pattern

- **Sandboxed throwaway containers with zero credentials or network egress:** If the agent is running inside an ephemeral microVM with no mounted cloud credentials, no SSH keys, and no external network route (for example, an isolated LeetCode/benchmark grading container), a 5-tier severity gate is unnecessary ceremony.
- **Replacing real IAM/K8s RBAC with agent-side AST checks:** An AST classifier is an **application-level seatbelt**, not a security boundary against a compromised binary. Always pair agent-side severity gates with least-privilege cloud IAM roles ([CCE entitlement analysis](/blog/coding-agent-least-privilege-cce/)) and out-of-process policy enforcement ([OPA guardrails](/blog/why-opa-for-ai-agent-guardrails/)).

*([updated 2026-Dec-03 — added `PlanModeGuard` follow-up] For how we reuse this exact `mvdan.cc/sh/v3/syntax` AST walker inside **`PlanModeGuard`**—permitting non-mutating `git diff` and `rg` checks during Plan Mode while deterministically blocking redirects, unquoted heredoc `$(...)` mutators, and premature source edits—see [`#95`: Engineering Plan Mode and Prefix-Cached `Fork` Subagents in Go](/blog/plan-mode-guard-context-fork-subagents-go/).)*
