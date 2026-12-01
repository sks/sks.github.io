# Speaker Notes & Multi-Conference CFP Package — Talk G: MCP Security, 3-Legged OAuth 2.1 Delegation & Production Pitfalls in Go

- **Canonical Talk Directory:** [`talks/mcp-security-oauth2-pitfalls-2027/`](/Users/sabithks/src/github.com/sks/sks.github.io/talks/mcp-security-oauth2-pitfalls-2027)
- **Starter Pack & Live D3 Simulator:** [`/start/mcp-security-oauth2/`](https://productionnotes.dev/start/mcp-security-oauth2/)
- **Target Open Conference CFPs (2027):**
  1. **AGNTCon + MCPCon North America 2027** (San Francisco, CA) — [sessionize.com/agntcon-mcpcon-north-america-2027](https://sessionize.com/agntcon-mcpcon-north-america-2027/)
  2. **BSidesSF 2027** (San Francisco, CA) — [pretalx.com/bsidessf-2027/cfp](https://pretalx.com/bsidessf-2027/cfp)
  3. **OWASP BASC 2027** (OWASP Boston AppSec, Boston, MA) — [sessionize.com/owasp-basc-2027](https://sessionize.com/owasp-basc-2027/)
  4. **KCD Texas 2027** (CNCF Kubernetes Community Days, Austin, TX) — [kcdtexas.org/2027/cfp](https://kcdtexas.org/2027/cfp/)
  5. **Identiverse 2027** (Identity & OAuth/OIDC Track)
  6. **GopherCon 2027** (Production Go Systems Track)

---

## 1. Ready-to-Paste CFP Submissions Tailored by Conference Track

### Variant A — Agentic AI & Model Context Protocol Track (`AGNTCon + MCPCon North America 2027`, `AI Engineer World's Fair 2027`)
* **Title:** *Beyond `localhost` `stdio`: Securing Multi-Tenant Model Context Protocol (MCP) Gateways, 3-Legged OAuth 2.1, and Stateless `2026-07-28` Transports in Go*
* **Abstract (Copy-Paste):**
  > Almost every Model Context Protocol (MCP) tutorial runs a single-user `stdio` child process on a laptop. When you move MCP into multi-tenant enterprise production over Streamable HTTP—combining remote SaaS MCP vendors, 3-legged user OAuth 2.1 integrations, autonomous Slack and cron triggers, and private customer VPC execution—that implicit trust model breaks down in ways most teams only discover during an outage or security audit.
  >
  > In this session, we share eight real production pitfalls and the Go reference architecture that fixed them. We walk through: (1) our Three-Door MCP Split (`/mcp`, `/mcp/gateway`, `:8084/mcp/internal`) enforced in CI via `go list -deps` to keep Kubernetes RBAC out of the core LLM worker; (2) single-level `call_tool` meta-wrapper unwrapping (`ToolCall.Resolve()`); (3) why a full-tree **OWASP MCP03 Tool Poisoning** pre-pass across `description`, string `default`, and string `enum` must execute *before* structural type validation so untyped sibling properties cannot mask prompt-injection payloads on Claude or Gemini; (4) our 5-State OAuth `Grant` Classifier that prevents one user's revoked `bad_refresh_token` from crashing an entire multi-integration SRE turn; (5) client-first dual-era MCP `2026-07-28` negotiation and 30-second K8s launch pins against dynamic AWS STS credential churn storms; and (6) zero-inbound customer VPC runners using ephemeral `X25519` (`x25519-aead-v1`) one-time sealed secrets.

### Variant B — AppSec & Identity Track (`BSidesSF 2027`, `OWASP BASC 2027`, `Identiverse 2027`)
* **Title:** *Defeating OWASP MCP03 Tool Poisoning and Excessive Agency: OAuth 2.0 Token Exchange (RFC 8693), OpenFGA ReBAC, and Zero-Trust MCP Gateways*
* **Abstract (Copy-Paste):**
  > When enterprises connect AI agents to third-party Model Context Protocol (MCP) servers and internal APIs, two vulnerability classes dominate red-team findings: **OWASP MCP03 (Tool Poisoning & Rug Pulls)** at the tool-discovery boundary, and **OWASP LLM06 (Excessive Agency & Confused Deputy)** at the OAuth delegation boundary.
  >
  > We begin by demonstrating how attackers hide prompt-injection directives inside MCP tool `description`, JSON Schema `default`, and `enum` fields using HTML comments (`<!--`), cross-tool shadowing cues, and Unicode Tag/Bidi smuggling (`U+202E`, `U+E0000`)—and how an untyped sibling property can mask those payloads on non-OpenAI models unless a full-tree poisoning pre-pass runs first. Next, we show why passing a human user's raw OAuth token to an autonomous agent is an anti-pattern, and walk through a production Go architecture combining **OAuth 2.0 Token Exchange (RFC 8693)** (`sub` + `act.sub`), **CNCF OpenFGA (ReBAC)** relationship delegation (`agent act_as user ∩ user can_execute tool`), project-scoped **Open Policy Agent (OPA)** role matrices (with static Rego AST bans on `http.send` and `net.lookup_ip_addr`), Slack magic-link identity bridging, and out-of-band `params._meta` governance verification.

### Variant C — Cloud-Native, Kubernetes & Go Track (`KCD Texas 2027`, `GopherCon 2027`)
* **Title:** *Architecting a Multi-Tenant MCP Gateway in Go: Kubernetes RBAC Isolation, Dynamic STS Launch Pins, OpenFGA + OPA, and Ephemeral X25519 VPC Runners*
* **Abstract (Copy-Paste):**
  > Operating a high-throughput Model Context Protocol (MCP) gateway in Go across multi-replica Kubernetes clusters and private customer VPCs introduces subtle distributed-systems and security failure modes.
  >
  > In this deep dive, we share how we extracted a PostgreSQL-free, LLM-runtime-free Streamable HTTP MCP gateway in Go (`cmd/mcp_gateway`) that instantiates request-local MCP servers per frame and enforces compile-time package isolation via `go list -deps`. We detail how dynamic Vault AWS STS credentials caused cross-replica thrashing storms during `prewarm → tools/list → resources/list` discovery—and how we solved it with in-process bind snapshots and 30-second Kubernetes launch-pin Secrets (`launch-pin-<hash>`) with dedicated orphan garbage collection. Finally, we walk through our outbound-only customer VPC runner, which generates an in-memory `X25519` keypair at boot, claims tasks from PostgreSQL (`FOR UPDATE SKIP LOCKED` + NATS wake), and unseals one-time `x25519-aead-v1` credential blobs in RAM without opening a single inbound firewall port.

---

## 2. Block Timing Breakdown (Adaptable to 20-Min, 30-Min, and 45-Min Slots)

| Slides | Section | 20-Min Slot | 30-Min Slot | 45-Min Slot (+ Live D3 Simulator Walkthrough) |
| :---: | :--- | :---: | :---: | :---: |
| **1–3** | Why `localhost` `stdio` Fails in Prod + The 5-Gate MCP Trust Factor Equation | `03:00` | `04:00` | `06:00` |
| **4–5** | Boundary 1A: Three-Door MCP Split (`go list -deps`) & `call_tool` Unwrapping | `02:30` | `03:30` | `05:30` |
| **6–8** | Boundary 1B: OWASP MCP03 Tool Poisoning, Sibling Mask Bug & 99.9% Safety SLO | `03:30` | `05:30` | `08:00` |
| **9–11** | Boundary 2: 3-Legged OAuth `bad_refresh_token` Isolation (5-State `Grant`) & Scope Picker | `03:00` | `04:30` | `07:00` |
| **12–14** | Boundary 3: RFC 8693 Token Exchange + OpenFGA (ReBAC) ∩ Project OPA + Slack/Cron | `03:00` | `05:00` | `07:30` |
| **15–17** | Boundary 4: Stateless MCP `2026-07-28`, STS Launch Pins, `_meta` & `X25519` VPC Runners | `02:00` | `03:30` | `05:30` |
| **18–20** | 6 Next-Horizon Hardening Controls, Production Checklist & Resources | `01:00` | `02:00` | `03:30` |
| **Total** | **Spoken Presentation + Q&A Buffer** | **`18:00` (+2m)** | **`28:00` (+2m)** | **`43:00` (+2m)** |
