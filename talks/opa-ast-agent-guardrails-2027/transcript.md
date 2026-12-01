# Spoken Presentation Script — Talk C: OPA & AST Shell Guardrails for AI Agents

**Title:** *System Prompts Are Not Authorization: Enforcing Deterministic Guardrails on AI Agent Tool Calls with Open Policy Agent (OPA) and AST Shell Analysis*  
**Slide numbers match [`deck.md`](./deck.md) / [`exports/deck.pdf`](./exports/deck.pdf) (20 slides).**

---

**Slide 1 — Title Slide**

Hello everyone. I’m Sabith K Soopy, Founding Principal Engineer at StackGen.

Today we’re going to talk about one of the most dangerous anti-patterns in enterprise AI engineering: treating a system prompt or a regular expression as an authorization boundary when giving an AI agent access to shell commands and Model Context Protocol—MCP—tools.

---

**Slide 2 — Two Lies Every AI Agent Builder Tells Themselves in Week 1**

Almost every engineering team that builds a tool-using coding or SRE agent tells themselves two comforting stories during week one.

First: *"We put a bold rule in the system prompt saying: Never run destructive commands in production."*
The problem is that a system prompt lives *inside* the stochastic token loop. The moment the agent reads a prompt-injected log line or hallucinates a recovery hypothesis, that instruction can be ignored or reinterpreted.

Second: *"We added a prefix regex allowlist for safe read-only commands like `git status`, `kubectl get`, and `cat`, and require human approval for everything else."*
Within forty-eight hours, you hit the **HITL Paradox**: operators get bombarded with forty approval pop-ups per incident and start clicking "Always Allow" out of sheer fatigue.
And even worse: you cannot secure an interpreter with a regular expression.

---

**Slide 3 — Four Ways a "Read-Only" Prefix Regex Gets Bypassed**

Look at these four commands. Every single one starts with an allowed prefix—`git status`, `cat`, or `kubectl get`—and none of them matches a naive blocklist for `rm -rf` or `sudo`.

In Bypass 1, a command substitution `$(curl ... -X POST)` hides inside a double-quoted argument after `&&`.
Look closely at Bypass 2: `cat << EOF > /tmp/triage-summary.md`. Many engineers forget that in POSIX shell and Bash, an **unquoted** heredoc delimiter (`<< EOF`) evaluates every `$(...)` and backtick command substitution inside the body *before* passing the stream to `cat`! Only a single-quoted delimiter (`<< 'EOF'`) treats the body as literal text. A regex cannot reliably distinguish those across multi-line scripts.
In Bypass 3, output redirection traverses out of the workspace via `../../../` into `~/.ssh/authorized_keys`.
And in Bypass 4, `git` is an allowed binary, but the `-D` flag force-deletes a release branch.

---

**Slide 4 — The Reference Architecture: Separating PEP from PDP**

In classical zero-trust security, **the client never authorizes itself**. An LLM proposing a tool call is an untrusted client.

So in our Go agent runtime, built on `trpc-agent-go`, we separate authorization into four deterministic components:
First, a pure-Go **AST Classifier** that parses shell and SQL syntax trees in microseconds with zero CGO.
Second, the **Policy Enforcement Point (PEP)** in the Go runtime, which builds a structured JSON **Factsheet** and refuses to run any side effect until the decision point answers.
Third, the **Policy Decision Point (PDP)**—CNCF Graduated project **Open Policy Agent (OPA)**—evaluating versioned Rego rules to return `allow`, `ask`, or `deny`.
And fourth, a scoped **Human-on-the-Loop (HITL) Gate** that pauses execution only when policy or severity requires human sign-off.

---

**Slide 5 — Diagram: Control Plane vs. Data Plane OPA Architecture**

In the control plane at the top, Rego policies are versioned and attached to agents via Terraform or OpenTofu. In the data plane at the bottom, OPA evaluates the factsheet in-process on every tool call before execution.

---

**Slide 6 — Layer 1: Walking the Shell AST in Pure Go (`mvdan/sh`)**

Let’s look at Layer 1: how we eliminated regexes using `mvdan.cc/sh/v3/syntax`—the exact pure-Go POSIX and Bash parser behind `shfmt`, Dagger, and GoReleaser.

When an agent invokes `run_shell`, we parse the command string into a `*syntax.File` AST:
- If the shell parser returns a syntax error, we **fail closed** at `SeverityCritical`. Unparseable Bash never auto-executes.
- Next, we walk every node in the syntax tree using `syntax.Walk`:
  - On every `*syntax.CallExpr`, we inspect the binary name, subcommand, and flags.
  - On every `*syntax.Redirect`, we canonicalize the target path with `filepath.Clean` and check workspace containment and protected dotfiles (`~/.ssh`, `~/.aws`, `~/.gnupg`, `/etc`, `.env`).
  - On `*syntax.CmdSubst` and `*syntax.ProcSubst`, we walk recursively inside `$(...)`, backticks, and `<(...)`.
  - And on `*syntax.Heredoc`, we inspect `Heredoc.Op` and delimiter quoting: if the delimiter is unquoted, we walk the inner `WordParts` for embedded `CallExpr` nodes!
- Finally, the compound command’s severity is the **maximum severity** across all visited AST nodes.

---

**Slide 7 — Diagram: AST-Based Shell Severity and 5-Tier Gate**

This single pure-Go AST walk runs in under fifty microseconds and turns an opaque shell string into a verifiable list of invoked binaries, flags, target paths, and risk reasons.

---

**Slide 8 — The 5-Tier Tool Severity Taxonomy**

Why five severity tiers instead of a binary `read_only` boolean?
Because in real engineering workflows, not all writes carry the same blast radius:
- **Tier 0 (`SeverityRead`)** is pure observation (`git status`, `kubectl get`, `grep`). Auto-allowed with zero friction.
- **Tier 1 (`SeverityLow`)** covers reversible workspace-confined edits and running `go test`. Auto-allowed in interactive development so the agent doesn't nag the developer.
- **Tier 2 (`SeverityMedium`)** covers outbound network fetches or creating draft PRs. Allowed, but governed by a rolling hourly rate budget (`golang.org/x/time/rate`) so a runaway loop cannot spam external APIs.
- **Tier 3 (`SeverityHigh`)** covers package installs, infrastructure scaling, or writes outside the workspace. Pauses for human approval (`ask`).
- **Tier 4 (`SeverityCritical`)** covers destructive operations (`rm -rf`, `terraform destroy`, touching `~/.aws`, or syntax errors). This triggers **Forced One-Time HITL (`OneTimeOnly = true`)**—which explicitly disables the "Always Allow for Session" cache so a single approval cannot be reused on a subsequent destructive call.

---

**Slide 9 — Context Matters: `TurnOrigin` Escalation for Webhooks & Alerts**

Here is a subtlety that catches many agent teams off guard: **who triggered the agent turn changes the threat model.**

When an engineer types a prompt in VS Code or a CLI (`OriginInteractiveUser`), a human is actively watching the screen.
When an autonomous SRE agent is woken up at 3 AM by an external PagerDuty webhook, a Slack mention, or a GitHub issue comment (`OriginExternalTrigger`), the input payload may contain untrusted user text or prompt-injected log lines—and nobody is watching the terminal.

By propagating `TurnOrigin` through the Go context, our policy gate automatically escalates any mutation triggered by `OriginExternalTrigger` by **`+1` severity tier**, and **fails closed** on any action requiring interactive one-time confirmation.

---

**Slide 10 — Layer 2: Evaluating the Structured Factsheet in OPA (Rego)**

Once the AST classifier extracts the structured facts, the Go PEP packages them into a JSON **Factsheet** alongside the agent’s identity, `TurnOrigin`, MCP tool annotations, target environment, and UTC timestamp.

Notice what this buys you: your security team writing Rego policies in OPA never has to write fragile regexes in Rego to parse Bash commands! They simply write clean declarative rules against `input.tool.ast_severity`, `input.tool.invoked_binaries`, and `input.agent.turn_origin`.

---

**Slide 11 — Diagram: OPA at the Tool Boundary**

OPA sits strictly outside the model loop. Even if the LLM is 100% convinced it should run a command, the PEP blocks execution unless OPA returns `allow: true`.

---

**Slide 12 — Solving the HITL Paradox: `allow`, `ask`, and `deny` in Rego**

Here is a complete three-state Rego policy:
- `default allow := false` and `default approval_required := false`.
- Rule 1 auto-allows `SeverityRead` calls that don’t touch sensitive namespaces—eliminating 90% of approval fatigue during incident triage.
- Rule 2 permits `SeverityMedium` and `SeverityHigh` calls in `prod` *only* when `turn_origin != "OriginExternalTrigger"` AND sets `approval_required := true` so the runtime pauses for a human approver.

---

**Slide 13 — Diagram: Allow / Ask / Deny Decision Flow**

And because we also support `approval_authorization` Rego policies, OPA even governs *which* human principals on Slack or in VS Code are authorized to click the **Approve** button for a production action.

---

**Slide 14 — Time-Based Change Freezes in Rego (`time.now_ns()`)**

Because OPA has built-in time functions (`time.now_ns()`, `time.weekday()`, `time.clock()`), enforcing a weekend change freeze takes ten lines of Rego.
During Friday after 4 PM Pacific through Sunday, any `SeverityHigh` or `SeverityCritical` tool call is automatically denied unless a `break_glass_incident_active` context flag is present.

---

**Slide 15 — Diagram: Time-Window Policy Enforcement**

Best of all, in `opa test`, you can mock `time.now_ns()` or pass an explicit timestamp in the test fixture to deterministically test Friday 3:59 PM versus Friday 4:01 PM in milliseconds in CI.

---

**Slide 16 — Managing Agent Guardrails as Code with OpenTofu / Terraform**

How do you keep policies consistent across dozens of agents and subagents?
First, every Rego policy is unit-tested in CI with `opa test`—the fast, zero-LLM base of our AI Agent Testing Pyramid.
Second, policies are provisioned and attached via OpenTofu or Terraform (`sg_policy` and `sg_agent_policy_attachment`).
Third, when a parent agent spawns a child subagent in a hierarchical `ReAcTree` workflow, the runtime enforces **monotonic permission narrowing** ($\text{ChildPerms} \subseteq \text{ParentPerms}$): a parent agent can never launder a privileged command by delegating it to a subagent.

---

**Slide 17 — Diagram: Policy-as-Code Attachment Pipeline**

Every policy change goes through standard Git pull-request review, automated `opa test` fixtures, and Terraform plan/apply.

---

**Slide 18 — Defense in Depth: Stacking Runtime OPA with Build-Time E-SBOMs**

Finally, zoom out to the two privilege planes every agentic engineering team must govern:
- **Plane 1 (Runtime Tool Execution):** Governed by our `mvdan/sh` AST classifier, 5-tier severity matrix, and Open Policy Agent Rego policies.
- **Plane 2 (Application Code the Agent Writes):** Governed at commit/PR time by `tree-sitter` Static Code-to-Cloud Entitlement SBOMs (`stackgenhq/cce-action@v1`).

Neither plane trusts an LLM to police itself.

---

**Slide 19 — Hands-On Open-Source Labs & Five Takeaways**

You can clone our open-source Rego policy suite and test fixtures right now from `github.com/sks/sks.github.io/tree/main/samples/aiden-opa-policies` and run `make opa-test`.

Take these five rules back to your team Monday:
1. Never use system prompts or regexes as authorization boundaries.
2. Parse shell commands into an AST (`mvdan.cc/sh/v3/syntax`) and fail closed on syntax errors.
3. Use a 5-Tier Severity Matrix with `OneTimeOnly` on `SeverityCritical`.
4. Propagate `TurnOrigin` to escalate unattended webhook/alert runs.
5. Externalize policy decisions to OPA (Rego), unit-tested with `opa test` and managed via OpenTofu/Terraform.

---

**Slide 20 — Thank You & Open-Source Resources**

All code samples, Rego policies, and our five-part engineering series are live at `productionnotes.dev`. Thank you, and I’d love to take your questions!
