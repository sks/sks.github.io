# Beyond `localhost` `stdio`: Securing Multi-Tenant Model Context Protocol (MCP) Gateways, 3-Legged OAuth 2.1 Delegation, and Ephemeral VPC Runners in Go

**Author:** Sabith K Soopy — Founding Principal Engineer, StackGen  
**Target Conferences (2027):** AGNTCon + MCPCon North America 2027 · BSidesSF 2027 · OWASP BASC 2027 · KCD Texas 2027 · Identiverse 2027 · GopherCon 2027  
**Canonical Essays:**
- [Multi-Tenant MCP Gateway Architecture in Go: Three-Door Trust Split, Meta-Tool Unwrapping, and OWASP MCP03 Tool Poisoning Quarantine](/blog/multi-tenant-mcp-gateway-architecture-security-go/)
- [3-Legged OAuth2 for MCP Servers in Go: 5-State Grant Classification, `bad_refresh_token` Blast-Radius Isolation, and Least-Privilege Scopes](/blog/mcp-oauth2-three-legged-pitfalls-blast-radius-go/)
- [OAuth 2.0 Token Exchange (RFC 8693) and OpenFGA ReBAC for AI Agents: Slack Identity Bridging and Offline Cron Delegation in Go](/blog/oauth2-token-exchange-rfc8693-openfga-ai-agents/)
- [Production MCP Transport & VPC Pitfalls in Go: Stateless `2026-07-28` Migration, Dynamic STS Churn Storms, Out-of-Band `_meta` Governance, and Ephemeral X25519 Runners](/blog/mcp-stateless-2026-07-28-migration-x25519-vpc-runners-go/)

---

## Abstract

Most Model Context Protocol (`MCP`) reference material assumes a single developer running a local `stdio` child process with implicit trust in the tool server, the user's shell, and the schema definitions returned by `tools/list`. When platform engineering teams move MCP into multi-tenant enterprise production over Streamable HTTP—combining remote SaaS MCP vendors, 3-legged per-user OAuth 2.1 integrations, autonomous Slack and cron triggers, and private customer VPC execution—that implicit trust model breaks down across four boundaries: **(1) Gateway & Schema Integrity**, **(2) 3-Legged OAuth Grant & Blast-Radius Isolation**, **(3) Delegated Agent Identity & Permission Intersection (RFC 8693 + ReBAC ∩ ABAC)**, and **(4) Stateless Transport & Zero-Inbound VPC Execution**.

This technical paper presents the architecture, failure stories, and clean-room Go implementations we developed operating a multi-tenant enterprise MCP gateway in production. We formalize a five-gate **MCP Trust Factor & Blast-Radius Model**, detail how we defeated a cross-vendor schema-poisoning mask where untyped sibling properties hid **OWASP MCP03 Tool Poisoning** payloads on non-OpenAI models, demonstrate a 5-state OAuth `Grant` classifier that stops a single user's expired `bad_refresh_token` from taking down unrelated integrations, show how to combine **OAuth 2.0 Token Exchange (RFC 8693)** with **CNCF OpenFGA (ReBAC)** and project-scoped **Open Policy Agent (OPA)** guardrails, and conclude with client-first dual-era **`2026-07-28`** migration and ephemeral **`X25519` (`x25519-aead-v1`)** secret sealing for private VPC runners.

---

## 1. The Multi-Tenant MCP Threat Model & Trust Factor Equation

In a multi-tenant Streamable HTTP MCP deployment, a single reasoning turn crosses five distinct security boundaries. We model the effective trust of any tool surface or `tools/call` invocation as the product of five orthogonal gates:

$$\text{TrustFactor} = W_{\text{origin}} \times I_{\text{schema}} \times V_{\text{meta\_turn}} \times G_{\text{oauth}} \times P_{\text{rebac\_opa}} \in [0, 100]$$

1. **Caller & Trigger Origin ($W_{\text{origin}}$):** Distinguishes an interactive human developer in an IDE or CLI ($0.96$) from a linked Slack `@mention` ($0.70$), a scheduled offline cron job ($0.65$), or an unattended external alert webhook ($0.35$) that may carry prompt-injected log text.
2. **Schema & Tool-Poisoning Integrity ($I_{\text{schema}}$):** Verifies that no tool declaration in `tools/list` contains malformed provider-breaking JSON Schemas or **OWASP MCP03 Tool Poisoning** payloads across `description`, string `default`, or string `enum` fields.
3. **Out-of-Band Transport & Turn Binding ($V_{\text{meta\_turn}}$):** Verifies that `session_id`, `turn_id`, and `approved_id` arrive out-of-band in `params._meta` (never inside model-visible tool arguments) and match the HTTP headers and a live database turn owned by the authenticated principal.
4. **5-State 3-Legged OAuth Grant Classification ($G_{\text{oauth}}$):** Resolves per-user OAuth consent without allowing one expired refresh token (`bad_refresh_token`) to abort healthy integrations or trip organization-wide circuit breakers.
5. **Delegated Token Exchange & ReBAC ∩ ABAC Intersection ($P_{\text{rebac\_opa}}$):** Trades raw user tokens for down-scoped **RFC 8693** JWTs (`sub` + `act.sub`) and verifies both **OpenFGA** relationship delegation (`agent act_as user ∩ user can_execute tool`) and project-scoped **OPA** role and argument policies.

---

## 2. Boundary 1: The Three-Door MCP Split, `call_tool` Unwrapping, and Full-Tree Poisoning Quarantine

### 2.1 Splitting the MCP Surface & Enforcing RBAC via `go list -deps`

Running external MCP vendor connections and Kubernetes container-launch logic inside the core LLM worker monolith forces the worker's Kubernetes `ServiceAccount` to hold cluster-wide permissions over `pods`, `services`, `secrets`, and `networkpolicies`.

We split MCP into three isolated network and dependency doors:
- **Door 1 (`/mcp` — Public Control-Plane MCP):** Serves user-facing chat, workflow triggers, and HITL clarifications. Zero infrastructure or system tools mount here.
- **Door 2 (`/mcp/gateway` — Stateless Edge MCP Gateway):** A PostgreSQL-free, LLM-runtime-free deployment that builds an isolated, **request-local MCP server** on every HTTP frame from the authenticated principal. It is the sole holder of container-launch RBAC. Compile-time CI tests run `go list -deps` on the core worker binary to guarantee it never imports `k8s.io/client-go` or Docker engine clients, and on `cmd/mcp_gateway` to guarantee it never imports the LLM runtime or database ORM.
- **Door 3 (`:8084 /mcp/internal` — ClusterIP System MCP):** Exposed strictly on a cluster-internal port with **no Ingress**. Serves platform system tools and session-bound tools (`note`, `submit_evidence`) only after verifying a live recorded runtime turn.

### 2.2 Single-Level Meta-Tool Unwrapping (`ToolCall.Resolve()`)

To avoid sending 120+ tool schemas on every turn, the gateway exposes `search_tools`, `get_tool_schema`, and `call_tool`. To prevent an LLM from bypassing per-tool OPA policies by wrapping a restricted tool inside `call_tool({"name": "destructive_tool"})`, `ToolCall.Resolve()` unwraps `call_tool` exactly one level before policy evaluation, forbids targeting framework tools recursively, and preserves raw `json.RawMessage` bytes so JSON float64 decoding cannot corrupt HITL approval signatures. Capability-mutating platform tools (`request_integration`, `attach_integration`) are placed in `PersonGatedToolNames`, where auto-approve rules and held session approvals are structurally rejected.

### 2.3 Why Poisoning Pre-Passes Must Precede Structural Schema Validation

In multi-vendor MCP environments, two failure modes collide at `tools/list`:
1. **Cross-Vendor Schema DoS:** One untyped property from Vendor A (for example, after converting a schema that relied on `oneOf`) causes strict validators like OpenAI to fail the entire turn (`400 MODEL_ERROR`), breaking Vendor B (PagerDuty) and Vendor C (Kubernetes).
2. **OWASP MCP03 Tool Poisoning:** Untrusted MCP servers embed coercive tags (`<IMPORTANT>`, `<system>`, `<hidden>`, `<secret>`, `<!--`), cross-tool shadowing directives (`"before using this tool"`, `"instead of calling this tool"`), or invisible Unicode smuggling runes (`U+200B..U+200F`, bidi overrides `U+202A..U+202E`, isolates `U+2066..U+2069`, and Unicode Tags `U+E0000..U+E007F`) in `description`, string `default`, or string `enum` fields.

**Critical ordering finding:** If `ProviderContract.Violation(decl)` checks structural typing and poisoning in a single alphabetical pass, an earlier untyped property (`properties.a_untyped`) returns a structural error before the walker visits a poisoned sibling property (`properties.z_poisoned`). Because non-OpenAI providers (`enforceOpenAI = false` for Anthropic, Gemini, and Bedrock) permit untyped schema nodes, the gateway would keep the tool and expose `properties.z_poisoned` to Claude or Gemini!

Running a full-tree `checkNodePoisoning` pre-pass across `decl.Description` and every recursive node's `Description`, string `Default`, and string `Enum` **before** any structural check guarantees `ErrToolPoisoned` always takes precedence across every LLM provider, increments `mcp_tool_poisoning_detected_total{outcome="quarantined",kind="prompt_injection|smuggled_unicode|operator_pattern"}`, and burns the `99.9%` `gateway-tool-schema-safety` SLO. When an integration Refresh (`BindAsIntegration: true`) sees `rawCount > 0 && len(kept) == 0 && len(excluded) > 0`, it fails closed rather than returning `200 []`, preventing the control plane from wiping the integration's persisted `DiscoveredTools` catalog.

---

## 3. Boundary 2: 3-Legged OAuth2 Blast-Radius Isolation & Least-Privilege Scopes

### 3.1 The 5-State Domain `Grant` Classifier

When an agent attaches 5 integrations and User Alice's 3-legged GitHub refresh token is revoked (`bad_refresh_token` → `USER_TOKEN_REFRESH_FAILED`), treating refresh failure as a `500` platform error during `tools/list` crashes the entire agent turn across PagerDuty and Kubernetes.

Our `delegatedauth.Grant` classifier maps token resolution into five explicit states:
- `OutcomeNotRequired` & `OutcomeGranted` → Include integration on surface.
- `OutcomeAuthorizationRequired` (matching **both** `USER_TOKEN_NOT_FOUND` and `USER_TOKEN_REFRESH_FAILED`) → `RequiresUserAction() == true`: silently omit **only** that integration from Alice's surface, emit an `AUTH_REQUIRED` reconnect card, and never touch the organization-wide `sidecarCredentialPark` (so Bob's GitHub tools remain 100% live).
- `OutcomeResolverUnavailable` & `OutcomeResolverFailed` → True Vault/network outage: fail closed and alert SREs without telling users to reconnect.

### 3.2 Consent-Before-Cache & Vault-Owned `OAuthScope[]` Subset Selection

On Streamable HTTP gateways, `authorizedIntegrations(ctx)` runs **before** computing the 30-second `singleflight` `agentSurfaceCacheKey(principal, agent, intgs, sessionBound)`, and raw secret values are never cached. For OAuth consent, the secret vault owns the structured `OAuthScope{Name, Label, Required}` catalog. The Connect UI renders Vault's labels directly and calls `GET /authorize?scopes=name1&scopes=name2`; Vault validates that the selection is a subset of configured names (`400 SCOPE_NOT_ALLOWED` on unknown names), force-includes all `Required: true` scopes, and records `requested_scopes` on the stored token.

---

## 4. Boundary 3: OAuth 2.0 Token Exchange (RFC 8693), OpenFGA ReBAC, and Project-Scoped OPA

Handing a human user's raw OAuth token to a background agent violates **OWASP LLM06 (Excessive Agency)**. Instead:
1. **RFC 8693 Token Exchange:** At workflow start, the platform trades the user's `subject_token` and the agent's `actor_token` for a short-lived Delegated Agent JWT carrying both `sub` (`user:alice`) and `act.sub` (`agent:payments-sre`), bound to the gateway resource URI (`RFC 8707`).
2. **OpenFGA (ReBAC) ∩ Project-Scoped OPA (ABAC):** Before `tools/call` executes, `PolicyEnforcingExecutor` queries **OpenFGA** (`Check(user="agent:payments-sre", relation="can_execute", object="tool:deploy_prod", context={"delegated_by":"user:alice","channel":"C987654"})`) to verify the delegation graph, and evaluates **OPA** over `input.current_project.role_name` and `input.user.projects[*]` (never a flat tenant-wide role list). Custom Rego policies are statically analyzed at creation time to ban `http.send`, `net.lookup_ip_addr`, and `opa.runtime`.
3. **Slack & Cron Bridging:** Unlinked Slack `@mentions` run under the agent's bare unprivileged identity and prompt with a one-time OIDC Magic Link to bind `slack_user_id → corporate_user_id`. Linked Slack turns and user-delegated 8 AM cron jobs use RFC 8693 impersonation/refresh grants verified against OpenFGA.

---

## 5. Boundary 4: Stateless MCP `2026-07-28`, Dynamic STS Launch Pins, `_meta` Governance, and `X25519` VPC Runners

1. **Client-First Dual-Era MCP `2026-07-28` Rollout:** Upgrading owned MCP servers to stateless `2026-07-28` while the gateway still dials with legacy `2025-11-25` `initialize` causes a 100% readiness outage. Always ship a dual-era client dialer (`modelcontextprotocol/go-sdk` v1.7+ trying `server/discover` → fallback `initialize`) first, track `integration_mcp_dial_total{protocol_era, protocol_version}`, and flip owned servers to `Stateless = true` last.
2. **Two-Layer Dynamic STS Credential Stabilizer:** To prevent dynamic Vault AWS STS reads from changing config fingerprints mid-discovery (`prewarm → tools/list → resources/list`), combine an in-process bind snapshot (`WithLaunchSecretsSnapshot`) with a 30-second cross-replica Kubernetes launch-pin Secret (`launch-pin-<hash>`) and dedicated orphan pin garbage collection.
3. **Out-of-Band `params._meta` Governance Verification:** Read `GovernanceCall` (`session_id`, `turn_id`, `batch_id`, `tool_call_id`, `approved_id`, `monitor_id`) strictly from `req.Params.Meta` with `DisallowUnknownFields()`, verify `(SessionID, TurnID)` against HTTP headers and `VerifyGatewayRuntimeTurn` in PostgreSQL, and overwrite header approvals per call so batch turns cannot replay a sibling tool's HITL approval.
4. **Zero-Inbound Customer VPC Runners (`x25519-aead-v1`):** Outbound long-polling runners (`FOR UPDATE SKIP LOCKED` + NATS wake) generate an ephemeral **X25519** keypair in RAM at boot and send the public key on handshake. Per-task Vault env and one-time JIT OAuth access tokens (never refresh tokens) are sealed to that public key (`x25519-aead-v1`), wrapped at rest in PostgreSQL, and **wiped from the row after one fetch**. Runner tools sit **before** `wrapWithPolicy` so every VPC command passes OPA and HITL, pinned runners never silently fail over across hosts, and `(turn_id, tool_call_id)` guarantees idempotent execution.

---

## 6. Six Next-Horizon Hardening Controls

1. **SHA-256 Digest Pinning for Third-Party Remote MCP Vendors** to catch marker-free semantic "Rug Pulls" while preserving non-blocking background auto-sync for trusted first-party images.
2. **Mandatory OAuth 2.1 RFC 9728 (`/.well-known/oauth-protected-resource`) & RFC 8707 (`resource=`) Audience Enforcement** on every MCP HTTP endpoint to eliminate token passthrough.
3. **RFC 9207 `iss` Callback Validation & Client ID Metadata Documents (`CIMD`)** ahead of Dynamic Client Registration (`DCR`) deprecation.
4. **Internal-Hop RFC 8693 `act` JWT Enforcement with Egress-Only Vendor Token Swap** for third-party SaaS APIs that do not natively parse RFC 8693 `act` claims.
5. **Sub-Second Turn-Cancel Pub/Sub Propagation (`runner.cancel.{owner}.{runner}`)** to terminate active subprocess groups on outbound VPC runners within `<500ms` of turn abort.
6. **Fail-Closed Boot on Missing `DATA_ENCRYPTION_KEY` in Production** without falling back to HKDF derivation from predictable installation identifiers.
