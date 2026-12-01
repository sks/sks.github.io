# Speaker Notes & Multi-Conference CFP Package — Talk C: OPA & AST Shell Guardrails for AI Agents

- **Canonical Talk Directory:** [`talks/opa-ast-agent-guardrails-2027/`](/Users/sabithks/src/github.com/sks/sks.github.io/talks/opa-ast-agent-guardrails-2027)
- **Open-Source Code & Policy Suite:** [`samples/aiden-opa-policies`](/Users/sabithks/src/github.com/sks/sks.github.io/samples/aiden-opa-policies) · `mvdan.cc/sh/v3/syntax` · Open Policy Agent (CNCF Graduated)
- **Target Open Conference CFPs (Sorted by Deadline):**
  1. **Dec 14, 2026:** **TechMentor & Cybersecurity Live 2027** (Microsoft HQ, Redmond, WA) — [sessionize.com/TMCLMSHQ27](https://sessionize.com/TMCLMSHQ27/)
  2. **Dec 15, 2026:** **SunSecCon 2027** (Pasadena, CA) — [sunseccon.org/2027/cfp](https://www.sunseccon.org/2027/cfp)
  3. **Dec 20, 2026:** **BSidesSF 2027** (San Francisco, CA) — [pretalx.com/bsidessf-2027/cfp](https://pretalx.com/bsidessf-2027/cfp)
  4. **Dec 31, 2026:** **ACM-IEEE WIE Twin Cities: Enterprise Systems & Platforms in the AI Era** (Online — ACM-IEEE Co-Sponsored) — [sessionize.com/acm-ieee-wie-twin-cities](https://sessionize.com/acm-ieee-wie-twin-cities/)
  5. **Jan 15, 2027:** **OWASP BASC 2027** (OWASP Boston AppSec, Boston, MA) — [sessionize.com/owasp-basc-2027](https://sessionize.com/owasp-basc-2027/)
  6. **Jan 18, 2027:** **AGNTCon + MCPCon North America 2027** (San Francisco, CA) — [sessionize.com/agntcon-mcpcon-north-america-2027](https://sessionize.com/agntcon-mcpcon-north-america-2027/)
  7. **Jan 31, 2027:** **KCD Texas 2027** (CNCF Kubernetes Community Days, Austin, TX) — [kcdtexas.org/2027/cfp](https://kcdtexas.org/2027/cfp/)

---

## 1. Ready-to-Paste CFP Submissions Tailored by Conference Track

### Variant A — Security & AppSec Conferences (`BSidesSF 2027`, `OWASP BASC 2027`, `SunSecCon 2027`, `TechMentor & Cybersecurity Live 2027`)
* **Title:** *System Prompts Are Not Authorization: Defeating AI Agent Shell Escapes with Pure-Go AST Parsing (`mvdan/sh`) and Open Policy Agent (OPA)*
* **Abstract (Copy-Paste):**
  > Every security team that gives an AI coding or SRE agent a shell or Model Context Protocol (MCP) tool starts with the same two defenses: telling the LLM in its system prompt "never run destructive commands in production," and wrapping `run_shell` in a regex prefix allowlist (`git status`, `kubectl get`, `cat`). Both fail against real attacks. We begin by demonstrating four live bypasses against regex-guarded agent shell tools—including `$(...)` command substitution hidden inside unquoted `<< EOF` heredocs, relative path-traversal redirects, and flag-level mutations (`git branch -D`) triggered via prompt-injected log payloads (OWASP LLM06: Excessive Agency).
  >
  > Next, we present a deterministic zero-trust governance architecture built in Go using pure-Go POSIX/Bash Abstract Syntax Tree (AST) parsing (`mvdan.cc/sh/v3/syntax`) and CNCF Graduated project Open Policy Agent (OPA). We show how walking every `CallExpr`, `Redirect`, `CmdSubst`, and unquoted `Heredoc` node classifies commands into a 5-tier severity taxonomy (`SeverityRead` to `SeverityCritical`), why propagating caller `TurnOrigin` (`OriginInteractiveUser` vs. `OriginExternalTrigger` webhooks) prevents unattended prompt-injection lateral movement, how Forced One-Time HITL (`OneTimeOnly = true`) stops session-cache abuse, and how to unit-test agent Rego policies in milliseconds via `opa test`.

### Variant B — Cloud-Native / CNCF / Kubernetes Track (`KCD Texas 2027`, `ACM-IEEE WIE Twin Cities 2027`)
* **Title:** *Cloud-Native Governance for Autonomous SRE Agents: Separating PEP from PDP with Open Policy Agent (OPA), AST Shell Classification, and OpenTofu*
* **Abstract (Copy-Paste):**
  > When autonomous SRE and platform engineering agents investigate Kubernetes incidents and execute remediation tools, prompt instructions cannot serve as an access-control boundary, while requiring human approval on every tool call causes severe on-call approval fatigue.
  >
  > In this session, we share how we architected deterministic tool-call authorization for an enterprise Go agent runtime using CNCF Graduated project Open Policy Agent (OPA). We walk through separating the Policy Enforcement Point (PEP) in the Go runtime from the Policy Decision Point (PDP) in OPA, feeding structured AST shell analysis (`mvdan/sh`) and Kubernetes namespace context into Rego factsheets, enforcing time-based change-freeze windows (`time.now_ns()`), managing agent policies as code via OpenTofu/Terraform, and guaranteeing monotonic permission narrowing (`ChildPerms ⊆ ParentPerms`) when parent agents delegate to hierarchical subagents. Attendees receive an open-source lab repository (`samples/aiden-opa-policies`) with runnable Rego policies and `opa test` fixtures.

### Variant C — Agentic AI & Model Context Protocol Track (`AGNTCon + MCPCon North America 2027`)
* **Title:** *Zero-Trust MCP & Shell Tool Execution in Go: 5-Tier AST Severity, `TurnOrigin` Webhook Escalation, and Open Policy Agent (OPA) Guardrails*
* **Abstract (Copy-Paste):**
  > As Model Context Protocol (MCP) servers expose dozens of shell, database, and cloud infrastructure tools to autonomous agents, a binary `readOnlyHint: true/false` annotation is too coarse to prevent destructive side effects without drowning developers in human-in-the-loop (HITL) confirmation dialogs.
  >
  > Drawing on our production Go agent harness (`trpc-agent-go`) and VS Code Agent Host Protocol (AHP) integration, we present a 5-Tier Tool Severity & Containment Matrix combining static MCP annotations, pure-Go Bash/POSIX AST inspection (`mvdan.cc/sh/v3/syntax`), and embedded Open Policy Agent (OPA) Rego evaluation. We show how to auto-approve `SeverityRead` and workspace-scoped `SeverityLow` tool calls, enforce rolling hourly rate budgets (`golang.org/x/time/rate`) on `SeverityMedium`, trigger native IDE/Slack HITL approval cards on `SeverityHigh`, and enforce Forced One-Time HITL on `SeverityCritical` while automatically escalating unattended webhook/alert turns (`OriginExternalTrigger`) by +1 severity tier.

---

## 2. Block Timing Breakdown (Adaptable to 20-Min, 30-Min, and 45-Min Slots)

| Slides | Section | 20-Min Slot | 30-Min Slot | 45-Min Slot (+ Live `opa test` Demo) |
| :---: | :--- | :---: | :---: | :---: |
| **1–3** | Hook: Why Prompts & Regexes Fail + 4 Live Shell Bypasses (`<< EOF`) | `03:00` | `04:30` | `07:00` |
| **4–5** | Zero-Trust Reference Architecture: Separating Go PEP from OPA PDP | `01:55` | `03:00` | `04:30` |
| **6–7** | Layer 1: Walking the Shell AST in Pure Go (`mvdan.cc/sh/v3/syntax`) | `02:05` | `03:30` | `06:00` |
| **8–9** | The 5-Tier Severity Matrix & `TurnOrigin` Webhook Escalation | `02:15` | `03:30` | `05:30` |
| **10–13** | Layer 2: Structured Factsheets & Rego `allow` / `ask` / `deny` Policies | `03:15` | `05:00` | `07:30` |
| **14–15** | Time-Based Change Freezes (`time.now_ns()`) & Break-Glass Overrides | `01:30` | `02:30` | `04:00` |
| **16–17** | Policy-as-Code with OpenTofu/Terraform & Subagent Monotonicity | `01:35` | `02:30` | `04:00` |
| **18–20** | Defense-in-Depth (OPA + E-SBOM), Hands-On Labs & 5 Takeaways | `02:25` | `03:30` | `04:30` |
| **Total** | **Spoken Presentation + Q&A Buffer** | **`18:00` (+2m)** | **`28:00` (+2m)** | **`43:00` (+2m)** |
