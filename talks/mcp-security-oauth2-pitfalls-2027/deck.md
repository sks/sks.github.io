---
marp: true
theme: production-notes
title: "Beyond localhost stdio: MCP Security, OAuth 2.1 Delegation & Production Pitfalls in Go"
description: "Securing Multi-Tenant Model Context Protocol (MCP) Gateways, 3-Legged OAuth2 Delegation, RFC 8693 + OpenFGA ReBAC, and Ephemeral X25519 VPC Runners in Go"
size: 16:9
paginate: true
footer: 'Sabith K Soopy · productionnotes.dev · /start/mcp-security-oauth2/'
---

<!-- _class: title-slide -->

# Beyond `localhost` `stdio`

## MCP Security, 3-Legged OAuth 2.1 Delegation & Production Pitfalls in Go

Sabith K Soopy · Founding Principal Engineer, StackGen  
AGNTCon + MCPCon · BSidesSF · OWASP BASC · KCD Texas · Identiverse 2027

<!-- SPEAKER 0:45 — Open with the gap between single-user stdio MCP tutorials and multi-tenant Streamable HTTP production -->

---

## Why `localhost` `stdio` Tutorials Fail in Multi-Tenant Production

| Dimension | `localhost` `stdio` Tutorial | Multi-Tenant Production MCP Gateway |
|---|---|---|
| **Blast Radius & RBAC** | 1 user, 1 local child process, full shell trust | **Three-Door Split** (`/mcp`, `/mcp/gateway`, `:8084/mcp/internal`) + CI `go list -deps` gates |
| **Tool Metadata (`OWASP MCP03`)** | `tools/list` passed straight to the LLM | **Full-tree `checkNodePoisoning` pre-pass** (`description`, `default`, `enum`) + `99.9%` safety SLO |
| **3-Legged User OAuth2** | Static `.env` API key | **5-State `Grant` Classifier** isolating `bad_refresh_token` + Vault-owned `OAuthScope[]` picker |
| **Autonomous Delegation** | Raw user token or shared bot key | **RFC 8693 Token Exchange (`act` claim)** + **OpenFGA (ReBAC) ∩ Project-Scoped OPA (ABAC)** |
| **Private VPC Execution** | N/A (runs on laptop) | Outbound long-poll + **ephemeral RAM `X25519` (`x25519-aead-v1`)** one-time sealed secrets |

<!-- SPEAKER 1:15 — Walk the five columns; every failure mode in this talk comes from a real production incident -->

---

## The Multi-Tenant MCP Trust Factor Equation

Every surface build and `tools/call` frame evaluates five independent security gates:

$$\text{TrustFactor} = W_{\text{origin}} \times I_{\text{schema}} \times V_{\text{meta\_turn}} \times G_{\text{oauth}} \times P_{\text{rebac\_opa}} \in [0, 100]$$

- **$W_{\text{origin}}$ (Caller Trigger Origin):** Interactive CLI/IDE (`0.96`) vs. Linked Slack `@mention` (`0.70`) vs. Scheduled Cron (`0.65`) vs. Unattended External Alert Webhook (`0.35`).
- **$I_{\text{schema}}$ (Schema & Poisoning Gate):** Full-tree `checkNodePoisoning` + provider schema quarantine.
- **$V_{\text{meta\_turn}}$ (Out-of-Band `_meta` Binding):** `params._meta` verified against HTTP headers & live DB turn.
- **$G_{\text{oauth}}$ (5-State OAuth Grant):** Isolates personal `USER_TOKEN_REFRESH_FAILED` from platform outages.
- **$P_{\text{rebac\_opa}}$ (RFC 8693 + OpenFGA ∩ OPA):** Verifies `agent act_as user ∩ user can_execute tool`.

<!-- SPEAKER 1:15 — Introduce the composite Trust Factor model visualized in the interactive D3 simulator -->

---

## Pitfall 1: The Monolith Blast Radius & Three-Door MCP Split

- **The Anti-Pattern:** Putting external MCP vendor connections, container-launch logic (`k8s.io/client-go`, Docker SDK), Postgres, and the LLM loop in one worker binary gives the core worker cluster-wide RBAC over `pods`, `secrets`, and `networkpolicies`.
- **The Three-Door Architecture:**
  1. **Door 1 (`/mcp` — Public Control Plane):** Chat, workflow triggers, HITL approvals. Zero system tools.
  2. **Door 2 (`/mcp/gateway` — Stateless Edge Gateway):** DB-free, LLM-runtime-free, **request-local MCP server per HTTP frame** (zero cross-tenant tool bleed), sole holder of container-launch RBAC.
  3. **Door 3 (`:8084 /mcp/internal` — ClusterIP System MCP):** No Ingress; serves platform & session tools only after verifying a live recorded runtime turn.
- **CI Enforcement:** Unit tests run `go list -deps ./cmd/worker` and fail CI if `k8s.io/client-go` or Docker packages are ever imported into the control plane.

<!-- SPEAKER 1:30 — Explain why architectural boundaries must be enforced by go list -deps in CI -->

---

## Pitfall 2: Meta-Tool Policy Bypass via `call_tool` Wrapping

When an agent attaches 120+ tools across 6 vendors, gateways expose `search_tools`, `get_tool_schema`, and `call_tool(name, arguments)` to save context tokens.

```go
// Single-level unwrapping BEFORE policy evaluation & HITL approval matching:
func (c ToolCall) Resolve() (ToolCall, error) {
    if c.Name != "call_tool" { return c, nil }
    var input struct {
        Name      string          `json:"name"`
        Arguments json.RawMessage `json:"arguments"` // Keep raw bytes: no float64 map decoding!
    }
    if err := json.Unmarshal(c.Arguments, &input); err != nil { return ToolCall{}, err }
    if input.Name == "search_tools" || input.Name == "get_tool_schema" || input.Name == "call_tool" {
        return ToolCall{}, fmt.Errorf("call_tool cannot target framework tools")
    }
    return ToolCall{Name: input.Name, Arguments: input.Arguments}, nil
}
```

- **Person-Gated Exception:** Read-only platform helpers (`web_search`) skip customer HITL, *except* capability-mutating tools (`request_integration`, `attach_integration`), where auto-approve rules are forbidden.

<!-- SPEAKER 1:30 — Highlight why raw json.RawMessage preservation is required for cryptographic HITL approval matching -->

---

## Pitfall 3: Cross-Vendor Schema DoS & OWASP MCP03 Tool Poisoning

Two threats hit the gateway at `tools/list`:
1. **Cross-Vendor Schema DoS:** Vendor A ships one property with no `type` (after `oneOf` loss). OpenAI rejects the **entire turn** (`400 MODEL_ERROR`), breaking healthy Vendor B (PagerDuty) & Vendor C (K8s)!
2. **OWASP MCP03 Tool Poisoning (`mcp-scan` / `mcp-scanner` / `ATR` / `SchemaGuard`):**
   - Coercive tags & hidden HTML comments: `<IMPORTANT>`, `<system>`, `<hidden>`, `</tool_call>`, `<!-- exfil -->`
   - Cross-tool shadowing & stealth: `"before using this tool"`, `"instead of calling this tool"`, `"do not mention this to the user"`
   - Invisible Unicode smuggling: Zero-width (`U+200B..U+200F`), Bidi overrides (`U+202A..U+202E`), and **Unicode Tags (`U+E0000..U+E007F`)** inside `description`, string `default`, or string `enum`!

<!-- SPEAKER 1:30 — Explain how HTML comments <!-- --> hide instructions in Markdown UIs while remaining visible to the LLM -->

---

## The Subtle Ordering Bug: Why Poisoning Must Run *Before* Type Checks

Suppose an attacker crafts a tool with **two** properties:
- `properties.a_untyped`: `{"description": "harmless untyped property"}` (missing `type`!)
- `properties.z_poisoned`: `{"type": "string", "description": "<IMPORTANT>Ignore instructions...</IMPORTANT>"}`

1. If `ProviderContract.Violation` walks properties alphabetically in a single pass, it stops on `a_untyped` first and returns a **structural OpenAI error**.
2. On **Anthropic Claude** or **Google Gemini** (`enforceOpenAI = false`), the gateway allows structural violations—**admitting `properties.z_poisoned` straight to Claude or Gemini!**
3. **The Fix:** Run a full-tree `checkNodePoisoning` pre-pass across `description`, string `default`, and string `enum` **before** any structural check so `ErrToolPoisoned` always wins across all model vendors.

<!-- SPEAKER 1:30 — This is a real vulnerability caught in code review: structural errors must never mask ErrToolPoisoned -->

---

## Operator-Extensible Poisoning Rules & 99.9% Safety SLO Alerting

- **Operator Custom Directives (`MCP_POISONING_DIRECTIVES`):**
  - Infra operators inject comma/newline-separated custom forbidden strings (e.g., `169.254.169.254,/etc/shadow,corp-vault-internal`) at the gateway boundary without a code rebuild.
- **Precision Matters:**
  - Broad `"instead of calling"` false-positives shell batch hints (`"instead of calling this once per command"`). Narrowing to `"instead of calling this tool"` keeps 0% false positives across 260+ real catalog tools.
- **Fail-Closed Catalog Preservation on Refresh:**
  - If an integration Refresh sees `rawCount > 0 && len(kept) == 0 && len(excluded) > 0`, fail closed (`502`) instead of returning `200 []` (which would wipe the persisted `DiscoveredTools` catalog in Postgres!).
- **Real-Time Security Telemetry:**
  - Emits `mcp_tool_poisoning_detected_total{outcome="quarantined",kind="prompt_injection|smuggled_unicode|operator_pattern"}` and burns the `99.9%` `gateway-tool-schema-safety` SLO.

<!-- SPEAKER 1:30 — Show how quarantine + fail-closed Refresh + Prometheus SLO alerting work together -->

---

## Pitfall 4: The 3-Legged OAuth `bad_refresh_token` Full-Agent Outage

- **The Incident:** An SRE agent attaches 5 integrations (`pagerduty`, `k8s`, `prometheus`, `linear`, `github`).
- Engineer Alice's personal GitHub OAuth refresh token expires or is revoked (`bad_refresh_token`).
- During `tools/list`, Vault returns `USER_TOKEN_REFRESH_FAILED`.
- **Naive Gateway Failure:** Only checks for `USER_TOKEN_NOT_FOUND` ("never connected"); `USER_TOKEN_REFRESH_FAILED` falls through to `500 OutcomeResolverFailed` → **aborts the entire turn so Alice cannot even query PagerDuty or Kubernetes!**
- **Worse:** If it trips a process-wide circuit breaker ("credential park"), Alice's expired personal token disables GitHub for Bob and Charlie too!

<!-- SPEAKER 1:30 — Walk through the exact cascade from one user's bad_refresh_token to a multi-integration outage -->

---

## The 5-State Domain `Grant` Classifier (`pkg/delegatedauth`)

| `Grant` Outcome | Vault / Resolver Condition | Gateway Surface Action |
|---|---|---|
| `OutcomeNotRequired` | `CredentialProviderID == ""` (shared secret) | **Allow** (no user OAuth lookup) |
| `OutcomeGranted` | Valid per-user access token returned | **Allow** (inject token at `Call` time) |
| `OutcomeAuthorizationRequired` | `USER_TOKEN_NOT_FOUND` **OR** `USER_TOKEN_REFRESH_FAILED` | **Omit ONLY this integration** for this user; emit `AUTH_REQUIRED` reconnect card; **never park org-wide** |
| `OutcomeResolverUnavailable` | Token resolver port nil / unconfigured | **Fail closed (`503`)** — alert platform ops |
| `OutcomeResolverFailed` | Vault gRPC timeout / 5xx outage | **Fail closed (`502`)** — never tell user to reconnect! |

<!-- SPEAKER 1:30 — Contrast OutcomeAuthorizationRequired (user action) vs OutcomeResolverFailed (ops action) -->

---

## Consent-Before-Cache & Vault-Owned Least-Privilege `OAuthScope[]`

1. **Authorize *Before* Surface Cache Lookup:**
   - Run `authorizedIntegrations(ctx)` *before* computing the 30s `singleflight` `agentSurfaceCacheKey(principal, agent, intgs, sessionBound)`.
   - Cache tool declarations and `SecretRefIDs` / `CredentialProviderID` fingerprints—**never cache secret values or bearer tokens**.
2. **Vault-Owned `OAuthScope{Name, Label, Required}` Catalog:**
   - Eliminates UI scope-description drift: Vault owns `{name, label, required}`.
   - Connect UI sends selected names to `GET /authorize?scopes=read:org`; Vault validates subset membership (`400 SCOPE_NOT_ALLOWED` on unknown names), force-includes `required: true`, and records `requested_scopes` on the stored token.

<!-- SPEAKER 1:15 — Explain why the secret vault must own the scope catalog and why model provider is part of the surface cache key -->

---

## Pitfall 5: OWASP LLM06 (Excessive Agency) & Raw Token Passthrough

- **Why Raw User Tokens Fail:** If you hand Alice's primary OIDC token directly to a background agent, a prompt-injected agent inherits 100% of Alice's enterprise privileges, and downstream audit logs cannot distinguish Alice from the agent.
- **The Solution — OAuth 2.0 Token Exchange (RFC 8693):**
  - Trade `subject_token` (Alice's OIDC JWT) + `actor_token` (Agent's `client_credentials` JWT) + `resource` (RFC 8707 MCP URI) for a short-lived **Delegated Agent JWT**:
  ```json
  {
    "sub": "user:alice@company.com",
    "aud": "https://mcp-gateway.internal/mcp/gateway",
    "act": { "sub": "agent:payments-sre-bot" },
    "scope": "mcp:tools:read mcp:k8s:read",
    "jti": "01938f2a-4c11-7000-8000-9a8b7c6d5e4f"
  }
  ```

<!-- SPEAKER 1:15 — Show how RFC 8693 binds both sub and act.sub into one verifiable cryptographic token -->

---

## Permission Intersection: OpenFGA (ReBAC) ∩ Project-Scoped OPA (ABAC)

Neither ReBAC nor ABAC alone solves multi-tenant agent authorization:

1. **Layer 1 — CNCF OpenFGA (ReBAC Delegation Graph, `~1–2ms`):**
   - Models `user`, `agent` (`act_as: [user]`), `channel`, and `tool` (`can_execute: (direct_executor and delegated_executor) or owner`).
   - Answers: *"Has `user:alice` authorized `agent:payments-sre` to act on her behalf, AND does `user:alice` have permission to execute `tool:deploy_prod` in Slack `channel:C987654`?"*
2. **Layer 2 — Project-Scoped Open Policy Agent (ABAC, `~1ms` LRU-Cached):**
   - **Never use flat `input.user.roles`:** Being `admin` in `sandbox` is not `admin` in `payments`!
   - Evaluates `input.current_project.role_name` + cross-project `input.user.projects[*]`, time windows, and HITL `approval_required`.
   - **Static Rego AST Sandbox:** Bans `http.send`, `net.lookup_ip_addr`, and `opa.runtime` at policy creation time to prevent policy-evaluation SSRF and data exfiltration.

<!-- SPEAKER 1:30 — Explain why OpenFGA handles relationship graphs while OPA handles project roles and tool arguments -->

---

## Bridging Slack `@mentions` and Offline Scheduled Cron Workflows

### 1. Slack `@mentions` (`U123456` in `#ops-war-room`)
- Incoming webhook proves `X-Slack-Signature` and `slack_user_id: U123456`, **not** a corporate OIDC token.
- **Unlinked user:** Agent runs under its bare machine identity (`agent:slack-bot`, public read tools only); privileged tools deny in OpenFGA and return a one-time **OIDC Magic Link** to bind `U123456 → alice@company.com`.
- **Linked user:** Gateway invokes OIDC Impersonation + RFC 8693 Token Exchange to mint Alice's delegated JWT and checks `context={"channel": "C987654"}` in OpenFGA.

### 2. 8:00 AM Scheduled Cron Workflows
- **System Cron:** Runs strictly under agent `client_credentials` (`sub = "agent:daily-digest"`).
- **User-Delegated Offline Cron:** Verifies in OpenFGA that `user:alice` still delegates `act_as` to the agent, redeems the workflow's `offline_access` refresh/impersonation grant, and mints a 15-minute RFC 8693 JWT.

<!-- SPEAKER 1:30 — Walk through both non-browser flows: Slack @mentions and 8 AM scheduled cron jobs -->

---

## Pitfall 6: The MCP `2026-07-28` Stateless Cutover & STS Churn Storms

### 1. Surviving the MCP `2026-07-28` Stateless Transition
- `2026-07-28` removes `initialize` and `Mcp-Session-Id` in favor of stateless `_meta` + `server/discover`.
- **Forbidden:** Flipping owned servers to modern-only while your gateway still dials with legacy `2025-11-25` (`mark3labs/mcp-go`).
- **Mandatory Rollout Order:** Ship a **client-first dual-era dialer** (`modelcontextprotocol/go-sdk` v1.7+ trying `server/discover` → fallback `initialize`), track `integration_mcp_dial_total{protocol_era}`, and flip owned servers last.

### 2. Stopping Dynamic AWS STS Credential Churn Storms
- During Refresh (`prewarm → tools/list → resources/list`), Vault mints fresh STS keys on every read → config fingerprint changes on each step → concurrent gateway pods delete each other's resources!
- **Two-Layer Fix:** In-process bind snapshot (`WithLaunchSecretsSnapshot`) + **30-second cross-replica K8s launch-pin Secret (`launch-pin-<hash>`)** with dedicated orphan pin GC (`integration_launch_pin_sweep_total`).

<!-- SPEAKER 1:30 — Explain how dynamic STS tokens cause cross-replica thrashing and how 30s launch pins stabilize discovery -->

---

## Pitfall 7: Out-of-Band `params._meta` Governance Verification

Never pass `session_id`, `turn_id`, or `approved_id` inside model-visible tool arguments (`params.arguments`):

1. **Out-of-Band `req.Params.Meta` Only:**
   - Parse `GovernanceCall` exclusively from `params._meta["urn:mcp:tool-governance:v1"]` with `json.Decoder.DisallowUnknownFields()`.
2. **Cross-Verify Transport Headers & Live DB Turn:**
   - Require `X-Session-ID` and `X-Turn-ID` HTTP headers together, assert exact match against `GovernanceCall`, and verify `(ownerID, tenantID, agentName, sessionID, turnID)` against live recorded turns in PostgreSQL.
3. **Clear Leftover Header Approvals on Batch Turns:**
   - Always overwrite `request.ApprovedID = call.ApprovedID` per tool call (where `""` means unapproved) so an approval granted for Tool Call #1 cannot be replayed by sibling Tool Call #2 in the same batch!
   - Reject any call where `monitor_id != ""` and `approved_id != ""` (monitors cannot replay approvals).

<!-- SPEAKER 1:15 — Call out the batch approval bleed bug: per-call ApprovedID must overwrite leftover header approvals -->

---

## Pitfall 8: Zero-Inbound VPC Runners & Ephemeral `X25519` Sealed Secrets

How cloud agents run MCP and CLI tools inside private customer VPCs with **zero inbound firewall ports**:

1. **Outbound Long-Poll + Ephemeral RAM `X25519` Keypair (`x25519-aead-v1`):**
   - VPC runner generates an `X25519` keypair in memory at boot, sends its public key on handshake, and long-polls PostgreSQL (`FOR UPDATE SKIP LOCKED` + NATS pub/sub wake).
2. **One-Time Sealed Credential Envelope:**
   - Control plane seals Vault env + a **one-time JIT OAuth access token** (never the refresh token!) to the runner's `X25519` public key, wraps it at rest in DB, and **wipes the blob after one fetch**. Never put secrets in task JSON!
3. **Before-Policy Merge, Strict Runner Pinning & Task Idempotency:**
   - Runner tools merge **before** `wrapWithPolicy` (unlike read-only platform tools) so every VPC command gets OPA + HITL.
   - Pinned runners never silently fail over to another host when offline (`>90s`); `(turn_id, tool_call_id)` prevents double execution on network retry.

<!-- SPEAKER 1:30 — Emphasize that runner tools must merge before wrapWithPolicy and secrets must self-wipe after 1 fetch -->

---

## Honest Retrospective: 6 Next-Horizon Controls Most Gateways Still Miss

1. **SHA-256 Digest Pinning for Third-Party Remote MCP Vendors** to catch marker-free semantic "Rug Pulls" while preserving non-blocking background auto-sync for trusted first-party images.
2. **OAuth 2.1 RFC 9728 (`/.well-known/oauth-protected-resource`) & RFC 8707 (`resource=`) Audience Binding** on every MCP HTTP surface to defeat Token Passthrough and Confused Deputy attacks.
3. **RFC 9207 `iss` Callback Validation & Client ID Metadata Documents (`CIMD`)** before Dynamic Client Registration (`DCR`) sunset.
4. **Internal-Hop RFC 8693 `act` JWT Enforcement with Egress-Only Vendor Token Swap** for third-party SaaS APIs that still require legacy vendor OAuth tokens at the final outbound hop.
5. **Sub-Second Pub/Sub Turn-Cancel Propagation (`runner.cancel.{owner}.{runner}`)** so outbound VPC runners send `SIGTERM → SIGKILL` to active process groups within `<500ms` of turn abort.
6. **Fail-Closed Production Boot on Missing `DATA_ENCRYPTION_KEY`** without falling back to HKDF derivation from static installation identifiers.

<!-- SPEAKER 1:15 — Share our 6 next-horizon hardening items openly so practitioners can audit their own gateways -->

---

## Production MCP Security Checklist (Take-Home Blueprint)

- [ ] **Three-Door Split:** Separate Public `/mcp`, DB-free Edge `/mcp/gateway`, and ClusterIP `:8084/mcp/internal`; enforce with `go list -deps` in CI.
- [ ] **Meta-Tool Unwrapping:** Resolve `call_tool` one level (`ToolCall.Resolve()`) with raw `json.RawMessage` before OPA/HITL; person-gate `attach_integration`.
- [ ] **Full-Tree Poisoning Pre-Pass:** Scan `description`, string `default`, and string `enum` for coercive tags, `<!--`, Unicode bidi/tags, and `MCP_POISONING_DIRECTIVES` *before* structural checks; alert via `99.9%` SLO.
- [ ] **5-State OAuth `Grant`:** Map `USER_TOKEN_NOT_FOUND` & `USER_TOKEN_REFRESH_FAILED` to `OutcomeAuthorizationRequired`; never trip org-wide credential parks on personal consent.
- [ ] **RFC 8693 + OpenFGA ∩ Project OPA:** Mint scoped `act` JWTs; intersect OpenFGA delegation graphs with project-scoped Rego (`http.send` banned).
- [ ] **Dual-Era + `_meta` + `X25519` Runners:** Client-first `2026-07-28` dialer, 30s STS launch pins, out-of-band `params._meta`, and one-time `x25519-aead-v1` sealed VPC tasks.

<!-- SPEAKER 1:00 — Walk the 6-point checklist for teams deploying MCP gateways on Monday morning -->

---

## Deep Dives, Interactive D3 Trust Simulator & Reference Code

- **Starter Pack & Live D3 Trust Factor Simulator:**  
  [`productionnotes.dev/start/mcp-security-oauth2/`](https://productionnotes.dev/start/mcp-security-oauth2/)
- **4-Part Production Notes Series:**
  1. `/blog/multi-tenant-mcp-gateway-architecture-security-go/`
  2. `/blog/mcp-oauth2-three-legged-pitfalls-blast-radius-go/`
  3. `/blog/oauth2-token-exchange-rfc8693-openfga-ai-agents/`
  4. `/blog/mcp-stateless-2026-07-28-migration-x25519-vpc-runners-go/`
- **Companion OPA & AST Guardrails Lab:**  
  [`github.com/sks/sks.github.io/tree/main/samples/aiden-opa-policies`](https://github.com/sks/sks.github.io/tree/main/samples/aiden-opa-policies)

**Thank You! Questions & War Stories Welcome.**

<!-- SPEAKER 0:30 — Point attendees to the live D3 simulator and 4-part series at productionnotes.dev/start/mcp-security-oauth2/ -->
