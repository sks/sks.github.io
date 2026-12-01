---
layout: post
title: "Production MCP Transport & VPC Pitfalls in Go: Stateless 2026-07-28 Migration, Dynamic STS Churn Storms, Out-of-Band _meta Governance, and Ephemeral X25519 Runners"
date: 2026-12-01 11:00:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 93
mermaid: true
description: "Four distributed-systems and security pitfalls that hit production Model Context Protocol (MCP) platforms at scale: (1) surviving the stateless MCP 2026-07-28 protocol transition without readiness outages via client-first dual-era negotiation, (2) stopping dynamic AWS STS credential churn storms across gateway replicas with 30-second launch pins, (3) defeating prompt-injected HITL approval and session spoofing with out-of-band params._meta verification, and (4) executing MCP tools inside private customer VPCs with zero inbound ports using ephemeral X25519 (x25519-aead-v1) sealed secrets."
image: /assets/images/diagrams/go-agents/mcp-dual-era-launch-pins-x25519-runner.svg
tags: [ai-agents, mcp, go, security, cryptography, architecture, kubernetes, sre, zero-trust]
permalink: /blog/mcp-stateless-2026-07-28-migration-x25519-vpc-runners-go/
faqs:
  - question: "What changed in the MCP 2026-07-28 specification, and why does upgrading owned MCP servers first cause a production outage?"
    answer: "The MCP 2026-07-28 specification retires the stateful initialize / initialized handshake and Mcp-Session-Id session tracking in favor of a stateless request/response core using per-request _meta, MCP-Protocol-Version headers, and optional server/discover. If you upgrade your owned MCP servers to modern stateless-only while your gateway client still dials with a legacy-only library (such as mark3labs/mcp-go through 2025-11-25), readiness probes, lazy warmup, and Test Connection fail closed immediately. The mandatory safe rollout order is client-first dual-era negotiation (using modelcontextprotocol/go-sdk v1.7+ to try server/discover and fall back to legacy initialize), followed by observability tracking (mcp_dial_total by protocol_era), and only enabling Stateless=true on owned servers last."
  - question: "How do dynamic cloud credentials (such as AWS STS tokens from Vault) cause a cross-replica thrashing storm during MCP discovery?"
    answer: "During an integration Refresh or cold discovery, an MCP gateway typically runs three sequential phases: prewarm, tools/list, and resources/list. If your integration computes a deterministic resource fingerprint from the resolved credentials, and Vault mints a brand-new temporary AWS STS credential pair on every read, each phase computes a different fingerprint—causing the gateway to tear down and recreate the integration resource that just became ready! Worse, across multiple gateway replicas, concurrent pods compute different fingerprints and kill each other's resources until the caller's deadline expires. Combining an in-process bind snapshot (sharing one Vault read across all discovery phases of a single build) with a 30-second cross-replica Kubernetes launch-pin Secret (and dedicated orphan pin garbage collection) eliminates dynamic credential churn."
  - question: "How do you prevent a prompt-injected LLM from spoofing Human-in-the-Loop (HITL) approval IDs or hijacking another session's turn over MCP?"
    answer: "Never accept session_id, turn_id, or approved_id inside model-visible tool arguments. Bind governance metadata strictly out-of-band inside MCP's req.Params.Meta ('params._meta') decoded with json.Decoder.DisallowUnknownFields(). Cross-verify the _meta envelope against the HTTP transport headers (X-Session-ID, X-Turn-ID) and a live database turn verification query (VerifyRuntimeTurn matching caller owner, tenant, and agent). Furthermore, on per-call governed turns, always overwrite any leftover HTTP header approval ID with the per-call _meta.approved_id (where empty means unapproved) so an approval granted for Tool Call A in a batch cannot be replayed by a sibling Tool Call B."
  - question: "How can a cloud-hosted AI agent execute MCP tools inside a private customer VPC without opening inbound firewall ports or leaking secrets in the task queue?"
    answer: "Run an outbound-only long-polling runner inside the customer VPC that claims tasks from a PostgreSQL queue (FOR UPDATE SKIP LOCKED with pub/sub wake notifications). At process boot, the runner generates an ephemeral X25519 keypair in memory and sends only its public key during the outbound HTTPS handshake. When a task requires Vault credentials or a one-time JIT OAuth access token, the control plane seals the secret bytes to the runner's X25519 public key (x25519-aead-v1), wraps the ciphertext at rest in PostgreSQL, and wipes the sealed blob from the database row immediately after one successful fetch. Secrets never appear in task JSON arguments, and tasks pinned to a named runner fail closed if that runner is offline (>90s without heartbeat) rather than silently failing over to a different machine."
  - question: "Why must remote VPC runner tools be merged into the MCP gateway surface before the policy wrapper rather than alongside internal platform tools?"
    answer: "Platform system tools (such as read-only knowledge search or skill loading) are merged after the gateway's policy wrapper so customers are not interrupted by HITL approval dialogs for internal context lookups. Remote runner tools execute real shell and CLI commands inside a customer's private network. Merging runner tools before wrapWithPolicy ensures every remote runner invocation passes through the exact same OPA evaluation and Human-in-the-Loop approval gate as cloud integration tools."
---

Across the first three posts of this series, we designed a **[Three-Door Multi-Tenant MCP Gateway with full-tree OWASP MCP03 Tool Poisoning quarantine](/blog/multi-tenant-mcp-gateway-architecture-security-go/)**, built a **[5-State 3-Legged OAuth2 `Grant` Classifier and Vault-owned scope picker](/blog/mcp-oauth2-three-legged-pitfalls-blast-radius-go/)**, and wired **[OAuth 2.0 Token Exchange (RFC 8693) with OpenFGA ReBAC and project-scoped OPA ABAC](/blog/oauth2-token-exchange-rfc8693-openfga-ai-agents/)**.

In this fourth and final post of the arc, we examine four **transport, distributed-systems, and private-VPC execution pitfalls** that only surface when an MCP platform runs across multi-replica Kubernetes clusters and hybrid customer networks:

1. **The MCP `2026-07-28` Stateless Protocol Transition Trap**
2. **Dynamic AWS STS Credential Churn Storms Across Gateway Replicas**
3. **Prompt-Injected Governance & HITL Approval Spoofing (`params._meta` vs. Model Arguments)**
4. **Zero-Inbound Customer VPC Tool Execution with Ephemeral `X25519` (`x25519-aead-v1`) Sealed Secrets**

**Key takeaways**

- **Migrate your MCP client dialer to dual-era *before* flipping owned servers to stateless `2026-07-28`.** A dual-era dialer (`modelcontextprotocol/go-sdk` v1.7+) negotiates modern `server/discover` and falls back cleanly to legacy `2025-11-25` `initialize`, surviving the 12-month mixed-vendor window without readiness outages.
- **Stabilize dynamic Vault STS reads across discovery phases and replicas.** Use an in-process bind snapshot (`WithLaunchSecretsSnapshot`) plus a 30-second cross-replica coordination pin (`launch-pin-<hash>`) with dedicated orphan GC so dynamic Vault credentials don't cause gateway pods to tear down each other's resources during `prewarm → tools/list → resources/list`.
- **Never trust governance or approval metadata from model-visible arguments.** Parse `GovernanceCall` exclusively from out-of-band `req.Params.Meta` with `DisallowUnknownFields()`, verify `(SessionID, TurnID)` against live database turn state, and overwrite header approvals per call so batch turns cannot replay a sibling tool's HITL approval.
- **Use outbound long-polling + ephemeral `X25519` (`x25519-aead-v1`) one-time sealed blobs for private VPC execution.** Generate the runner's private key in RAM at boot, seal per-task secrets to its public key, wipe the ciphertext after one fetch, and never fail over a host-pinned command to a different machine.
{: .key-takeaways}

---

![Production MCP Transport & VPC Pitfalls: Dual-Era 2026-07-28 Migration, Out-of-Band _meta Governance, and Ephemeral X25519 VPC Runners](/assets/images/diagrams/go-agents/mcp-dual-era-launch-pins-x25519-runner.svg)

---

## 1. Pitfall #1: Surviving the MCP `2026-07-28` Stateless Transition Without Outages

The [**MCP `2026-07-28` specification revision**](https://modelcontextprotocol.io/specification/draft/basic/versioning) makes a foundational change to how Model Context Protocol works over HTTP: it retires the stateful `initialize` / `initialized` handshake and `Mcp-Session-Id` header in favor of a **stateless request/response core** using per-request `_meta`, `MCP-Protocol-Version` headers, and optional `server/discover`.

| Protocol Era | Spec Versions | Wire Handshake & State |
|---|---|---|
| **Legacy Era** | `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05` | Stateful `initialize` → `initialized` handshake; optional `Mcp-Session-Id` session affinity |
| **Modern Era** | `2026-07-28`+ | Stateless per-request `_meta` + `MCP-Protocol-Version`; optional `server/discover`; zero transport session |

When a platform connects to both **external SaaS MCP vendors** (Datadog, Linear, New Relic, Slack, PagerDuty) and **owned internal MCP servers**, those endpoints will **not** flip on the same day.

Look at the two catastrophic mistakes teams make during this transition:
1. **Upgrading owned MCP servers to modern stateless-only first:** If your gateway or orchestrator still dials using a legacy-only client (such as `mark3labs/mcp-go` through `v0.57.0`, which only speaks up to `2025-11-25`), flipping your servers to modern-only causes readiness checks, lazy warmup, and `Test Connection` to fail closed with a 100% outage.
2. **Running two separate client stacks behind a feature flag:** Maintaining two parallel wire stacks doubles your error taxonomy, session-pool invalidation logic, and retry contracts.

### The Mandatory Safe Rollout Order: Client-First Dual-Era Negotiation

To survive the 12-month mixed-version window without a single readiness blip, enforce a strict four-phase rollout:

```mermaid
flowchart TD
  Dial["Gateway Dialer Connect()"] --> Discover["1. Try server/discover with modern _meta (2026-07-28)"]
  Discover -->|"Mutual 2026-07-28"| Modern["Stateless tools/call (No Mcp-Session-Id)"]
  Discover -->|"Discover 404 / -32601 / No mutual modern"| LegacyInit["2. Fallback to Legacy initialize (2025-11-25)"]
  LegacyInit --> LegacyCall["Session-bound tools/call"]
  Modern -->|"UnsupportedProtocolVersion"| Retry["Negotiate mutual version & retry"]
```

1. **Phase 1 — Ship a Dual-Era Gateway Dialer First (`modelcontextprotocol/go-sdk` v1.7+):** Wrap the official Go SDK behind your gateway dialer facade so every outbound connection attempts `server/discover` (`2026-07-28`) first and automatically falls back to legacy `initialize` (`2025-11-25`) when connecting to legacy servers.
2. **Phase 2 — Track Vendor Era Signals & Invalidate Dead Pooled Sessions:**
   - Record `integration_mcp_dial_total` and dial duration labeled by `(integration_type, protocol_era, protocol_version, outcome)`.
   - **Operational gotcha:** Never use unauthenticated probes to check whether a remote vendor has upgraded to `2026-07-28`—an unauthenticated probe simply returns `HTTP 401`, which proves nothing about the protocol era! Record the negotiated version only after an authenticated `server/discover` or `initialize` exchange.
   - When pooling Streamable HTTP sessions for legacy peers, **invalidate the pooled session immediately on any JSON-RPC transport failure** (`InvalidatePooled`) so the next acquire redials cleanly—and **never** place one-shot HITL retry dials (which carry extra `X-Approved-Id` headers) into the shared session pool.
3. **Phase 3 — Optional Per-Integration Protocol Pin:** Allow operators to pin a specific integration to `force-legacy` or `force-modern` if a third-party vendor ships a buggy `server/discover` rollout.
4. **Phase 4 — Flip Owned Servers to `Stateless = true` Last:** Only after your dual-era dialer is proven at `99%+` SLO across production and dogfood do you enable `StreamableHTTPOptions.Stateless = true` on your own MCP servers.

---

## 2. Pitfall #2: Dynamic AWS STS Credential Churn Storms Across Gateway Replicas

Here is a distributed-systems failure mode that took hours to diagnose in staging because every individual component was doing what it was designed to do.

When an operator clicks **Refresh** on an integration (or an uncached surface build runs), the MCP gateway performs three sequential steps:
1. **Prewarm** the integration resource
2. **`tools/list`** discovery
3. **`resources/list`** & **`prompts/list`** discovery

To keep integration resources isolated when credentials rotate, the gateway computes a deterministic **config fingerprint** (a SHA-256 hash over the integration identity, config, and resolved credential material). Whenever the fingerprint changes, the gateway replaces the old generation with a fresh one.

Now connect that to a secret vault that mints **dynamic temporary AWS STS credentials** (`AccessKeyId`, `SecretAccessKey`, `SessionToken`) on every `GetSecret` call:
1. During **Prewarm**, the gateway resolves Vault, gets STS token `T1` (fingerprint `fp_1`), and waits for the resource to become ready.
2. Two seconds later, during **`tools/list`**, the lazy provider resolves Vault again, gets a newly minted STS token `T2` (fingerprint `fp_2 != fp_1`), concludes the configuration changed, **and deletes the resource that just became ready!**
3. Across a 4-replica `mcp-gateway` Deployment, concurrent pods resolve `T3` and `T4`, deleting each other's resources in a death spiral until the caller hits its 120-second timeout!

### The Two-Layer Fix: In-Process Bind Snapshots + 30-Second Cross-Replica Launch Pins

We eliminated dynamic credential churn without introducing a long-lived in-memory secret cache by combining two layers:

1. **Layer 1 — In-Process Bind Snapshot (`WithLaunchSecretsSnapshot`):**
   At the start of an uncached integration surface build, the gateway attaches a request-scoped snapshot container to `ctx`:
   ```go
   // Vault may mint temporary STS credentials on every read. Keep all discovery
   // phases (prewarm, tools/list, resources/list) on one credential generation
   // within a single surface build without caching secrets across binds.
   ctx = bridge.WithLaunchSecretsSnapshot(ctx)
   ```
   The first successful Vault resolution inside that build populates the snapshot; `tools/list` and `resources/list` receive a cloned map of that exact credential generation (`fp_1`). Failed Vault reads are never stored, and the snapshot is garbage-collected as soon as the surface build returns.
2. **Layer 2 — Cross-Replica 30-Second Launch Pin (`launch-pin-<hash>`):**
   To stop concurrent `mcp-gateway` pods from fighting each other during a cold burst, `LaunchSecretsCoordinator` writes a short-lived Kubernetes Secret (`launch-pin-<workspace-hash>`, **30-second TTL**) keyed by workspace identity and non-secret launch inputs:
   - Secret values live strictly inside Kubernetes `Secret.Data`; labels and annotations carry only the expiry timestamp and a 12-byte SHA-256 content fingerprint hash—**never credential material**.
   - Concurrent gateway replicas create-or-adopt the active 30-second pin via optimistic concurrency (`ResourceVersion`) so every replica converges on the exact same fingerprint (`fp_1`).
   - **Crucial Kubernetes Quota Guard:** Because pin names embed the launch hash, a new credential generation after 30 seconds mints a new pin object. If you do not garbage-collect expired pins, leaked `launch-pin-*` Secrets will exhaust the namespace's Kubernetes `ResourceQuota` (`count/secrets`) and block all new launches! Our orphan sweeper lists `launch-pin-` Secrets independently of pod label selectors, deletes pins past `expiry + clockSkewGrace`, and exports `integration_launch_pin_sweep_total{outcome="swept|kept|failed|gone"}`.

---

## 3. Pitfall #3: Prompt-Injected Governance & HITL Approval Spoofing (`params._meta`)

In a multi-runtime platform where external harnesses (or Python/Go v2 agent loops) call tools through `/mcp/gateway`, the gateway needs per-call governance context:
- Which `session_id`, `turn_id`, `batch_id`, and `tool_call_id` does this call belong to?
- Is this an unattended background monitor call (`monitor_id != ""`) where human approval requests must be suppressed (`suppress_approval_request = true`)?
- Did a human already approve a paused HITL request for this specific tool call (`approved_id`)?

**If you pass `session_id` or `approved_id` inside model-visible tool arguments (`params.arguments`), a prompt-injected LLM can hallucinate or replay `approved_id` to bypass Human-in-the-Loop gates, or pass another tenant's `session_id` to write poisoned notes into their session!**

### The Out-of-Band `params._meta` & Live Turn Verification Contract

We enforce four rules on MCP tool governance metadata:

```go
package mcpgateway

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
)

// GovernanceMetaKey is the reserved out-of-band params._meta key.
const GovernanceMetaKey = "urn:mcp:tool-governance:v1"

// GovernanceCall binds one MCP tools/call frame to a recorded runtime turn.
type GovernanceCall struct {
	MonitorID               string `json:"monitor_id,omitempty"`
	SuppressApprovalRequest bool   `json:"suppress_approval_request,omitempty"`
	Version                 int    `json:"version"`
	SessionID               string `json:"session_id"`
	TurnID                  string `json:"turn_id"`
	BatchID                 string `json:"batch_id"`
	ToolCallID              string `json:"tool_call_id"`
	ApprovedID              string `json:"approved_id,omitempty"`
}

func (c GovernanceCall) Validate() error {
	// Rule 1: Unattended background monitors can NEVER request or replay HITL approvals!
	if c.MonitorID != "" && (!c.SuppressApprovalRequest || c.ApprovedID != "") {
		return fmt.Errorf("monitor calls cannot request or replay approvals")
	}
	if c.Version != 1 || strings.TrimSpace(c.SessionID) == "" || strings.TrimSpace(c.TurnID) == "" ||
		strings.TrimSpace(c.BatchID) == "" || strings.TrimSpace(c.ToolCallID) == "" {
		return fmt.Errorf("invalid tool governance metadata")
	}
	return nil
}

// GovernanceCallFromRequest reads ONLY params._meta, never model-visible arguments.
func GovernanceCallFromRequest(req mcp.CallToolRequest) (*GovernanceCall, error) {
	if req.Params.Meta == nil || req.Params.Meta.AdditionalFields == nil {
		return nil, nil
	}
	raw, ok := req.Params.Meta.AdditionalFields[GovernanceMetaKey]
	if !ok {
		return nil, nil
	}
	encoded, err := json.Marshal(raw)
	if err != nil {
		return nil, fmt.Errorf("encode tool governance metadata: %w", err)
	}
	var call GovernanceCall
	decoder := json.NewDecoder(bytes.NewReader(encoded))
	// Reject unknown fields so callers cannot smuggle shadow attributes.
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&call); err != nil {
		return nil, fmt.Errorf("parse tool governance metadata: %w", err)
	}
	if err := call.Validate(); err != nil {
		return nil, err
	}
	return &call, nil
}
```

Look at the three additional invariants enforced around `GovernanceCall`:
1. **Cross-Checking `_meta` Against HTTP Headers & Live Database Turns:** The gateway HTTP handler requires `X-Session-ID` and `X-Turn-ID` together, verifies that `GovernanceCall.{SessionID, TurnID}` matches the HTTP headers, and—before executing any session-bound tool on `:8084/mcp/internal` or authorizing via `ToolPolicyService`—calls `store.VerifyGatewayRuntimeTurn(ctx, ownerID, tenantID, agentName, sessionID, turnID)` against PostgreSQL. An unrecorded or mismatched turn is refused immediately.
2. **Preventing Batch Approval Bleed (`request.ApprovedID = call.ApprovedID`):** When an agent emits a batch of 3 tool calls in one turn and the human approves Tool Call #1, a legacy client might leave `X-Approved-Id` set on the HTTP connection. Inside `policyTool.Call`, whenever a `GovernanceCall` is present in `ctx`, we unconditionally overwrite `request.ApprovedID = call.ApprovedID` (even when `call.ApprovedID == ""`). That guarantees an empty per-call `ApprovedID` clears any leftover header approval so Tool Call #2 cannot piggyback on Tool Call #1's approval!
3. **Why `_meta` Beats HTTP Headers on Internal Pooled Hops:** When `/mcp/gateway` forwards a verified session-bound tool call to `:8084/mcp/internal`, it forwards `GovernanceCall` inside the JSON-RPC call's `params._meta`, **not** as an HTTP header. Why? Because `mcpdialer`'s connection pool keys pooled sessions by `(ServerURL, Headers)`. Putting per-turn `X-Session-ID` and `X-Turn-ID` in HTTP headers on the internal hop would change the pool key on every turn and open a brand-new TCP/MCP session per turn!

---

## 4. Pitfall #4: Zero-Inbound Customer VPC Execution with Ephemeral `X25519` Sealed Secrets

Many enterprise systems—a private Grafana instance, an internal Kubernetes management cluster, an on-prem PostgreSQL database—live inside a customer's private VPC with **zero inbound internet connectivity**. The cloud control plane cannot dial in.

Yet agents running in the cloud need to invoke MCP and CLI tools inside that VPC, test connections from the UI, and run app helpers—**without opening inbound firewall ports, without storing plaintext cloud credentials or OAuth refresh tokens in the task queue database, and without letting tool arguments dictate which container images run in the customer's cluster.**

```mermaid
sequenceDiagram
    participant Agent as Agent / MCP Gateway
    participant CP as Control Plane + Vault
    participant DB as PostgreSQL Task Queue
    participant Runner as Outbound VPC Runner (RAM X25519 Key)

    Runner->>CP: 1. Outbound HTTPS Handshake (sends ephemeral X25519 Public Key)
    Runner->>CP: 2. Long-Poll Task Queue (FOR UPDATE SKIP LOCKED + NATS wake)
    Agent->>CP: 3. tools/call -> Policy Wrap (OPA + HITL Check FIRST)
    CP->>CP: 4. Resolve Vault env + 1-time JIT OAuth Access Token (NO refresh token)
    CP->>DB: 5. Seal secrets to Runner X25519 PubKey (x25519-aead-v1) + AES-GCM at-rest wrap
    CP-->>Runner: 6. Wake poll & claim task + fetch sealed credential blob ONCE
    DB->>DB: 7. Wipe sealed credential blob from task row immediately after fetch
    Runner->>Runner: 8. Unseal in RAM -> execute tool -> POST result back
```

### The Six Security Invariants of Our Outbound VPC Runner

1. **Runnertools Sit *Before* the Gateway Policy Wrapper:**
   A tempting shortcut is to merge remote runner tools on `/mcp/gateway` through the same internal merge point used for read-only platform tools (`:8084/mcp/internal`). **We rejected that on safety grounds:** platform tools are merged *after* `wrapWithPolicy` so customers don't get HITL prompts for knowledge searches. Remote runner tools execute real shell and CLI commands on a customer's machine! Merging runner tools **before** `wrapWithPolicy` guarantees that every remote runner command passes through OPA policy evaluation and pauses for Human-in-the-Loop approval using the single unified approval record.
2. **Ephemeral In-Memory `X25519` Keypair (`x25519-aead-v1`) + One-Time Wipe:**
   - Secrets are **never** placed in task JSON arguments.
   - At process startup, the VPC runner generates an **X25519** keypair in memory (never written to disk) and sends its public key on the outbound handshake.
   - When a task requires credentials, the control plane seals the Vault environment map—plus a **one-time JIT OAuth access token** (never the long-lived OAuth refresh token!)—to the runner's X25519 public key using `x25519-aead-v1`, wraps the sealed blob at rest in PostgreSQL, and **clears the blob column from the database row immediately after one successful fetch**.
   - If a runner never sent a public key, or if the ciphertext fails AEAD authentication on the runner, the task is refused before any pod or subprocess starts.
3. **Trusted Manifest Images Only (No Argument-Driven Image Injection):**
   When an app helper needs a specialized container sidecar beside the runner, the caller sends a **helper ID**, never a container image reference. The control plane resolves the container image strictly from the signed application manifest so a prompt-injected tool argument can never choose what image runs inside the customer's Kubernetes cluster.
4. **Strict Runner Pinning (Zero Silent Cross-Host Failover):**
   Every runner tool name is bound to its target runner (`{runner_id}_{tool}` or the `runner_id` stored on the integration). If a runner stops heartbeating for **90 seconds**, it is marked offline and calls pinned to it **fail closed with an error naming that runner**—the control plane **never** silently fails over a command meant for `prod-vpc-runner-a` onto `staging-vpc-runner-b`.
5. **Logical Call Idempotency (`(turn_id, tool_call_id)`):**
   Network retries between the LLM runtime and `/mcp/gateway` must never execute a mutating shell command twice. The gateway keys task creation in PostgreSQL on `(turn_id, tool_call_id)` (or `call_id`) as an atomic get-or-create, so a retry after a dropped connection returns the existing task row.
6. **Honest Egress Boundaries (What Stays in the VPC vs. What Leaves):**
   As we document in our enterprise data-egress reviews, "outbound-only runner" does **not** mean "nothing leaves the VPC." Secrets mounted on the runner and tool *execution* stay inside the customer VPC, but **tool *outputs* (stdout/results) are posted back to the control plane so the LLM can read them on the next reasoning turn**—where they pass through our EGRESS PII redaction pipeline before reaching the model provider.

---

## 5. Where Our Architecture Still Needs Hardening (Next-Horizon Controls)

Auditing our transport and remote-runner stack surfaced two concrete engineering improvements we are actively implementing:

1. **Sub-Second Turn Cancellation Propagation to Outbound VPC Runners:**
   When a user clicks **Stop** on an active chat turn, cancelling the HTTP context immediately aborts in-cluster work, but a long-running command already claimed by a remote VPC runner historically kept running until the runner's next heartbeat poll (up to 90s) or the task's wall-clock budget expired. Publishing an immediate cancellation signal over our pub/sub backbone (`runner.cancel.{owner}.{runner}`) subscribed by the runner's control loop lets the runner send `SIGTERM → SIGKILL` to the active process group within `<500ms` of turn cancellation.
2. **Eliminating Predictable At-Rest Key Derivation Fallbacks:**
   While every task credential blob is end-to-end sealed to the runner's in-memory X25519 public key (`x25519-aead-v1`), the database column also applies an AES-256 at-rest encryption wrapper (`DATA_ENCRYPTION_KEY`). In early self-hosted convenience builds, if `DATA_ENCRYPTION_KEY` was omitted, the serializer fell back to deriving an HKDF key from a static installation identifier (`PLATFORM_INSTALLATION_IDENTIFIER`). In production deployments, anyone who can read the installation identifier could recompute that derived at-rest key—so production mode must **fail closed at boot** unless an explicit, independently rotatable 256-bit `DATA_ENCRYPTION_KEY` (or Cloud KMS envelope key, as covered in our [Go multi-cloud envelope encryption guide](/blog/gocloud-secrets-keeper-vs-database-envelope-encryption-go/)) is provided.

---

## Complete Series Recap & Production Checklist

Across this 4-part MCP Security & OAuth2 arc, we covered 16 production pitfalls and their Go reference defenses:

1. **[Post 1 — Multi-Tenant MCP Gateway Architecture](/blog/multi-tenant-mcp-gateway-architecture-security-go/):** Three-Door split (`/mcp`, `/mcp/gateway`, `:8084/mcp/internal`), `go list -deps` RBAC boundary tests, single-level `ToolCall.Resolve()` meta-tool unwrapping, and full-tree `checkNodePoisoning` (`description`, `default`, `enum`) quarantine + `99.9%` Sloth/OpenSLO alerting.
2. **[Post 2 — 3-Legged OAuth2 for MCP Servers](/blog/mcp-oauth2-three-legged-pitfalls-blast-radius-go/):** 5-state `delegatedauth.Grant` classification (isolating `bad_refresh_token` from platform outages), separating personal consent from org-wide `sidecarCredentialPark`, principal-scoped surface caching, Vault-owned `OAuthScope[]` subset pickers, and OAuth 2.1 RFC 8707 / RFC 9728 / RFC 9207 / CIMD.
3. **[Post 3 — OAuth 2.0 Token Exchange (RFC 8693) & OpenFGA ReBAC](/blog/oauth2-token-exchange-rfc8693-openfga-ai-agents/):** Trading user tokens for down-scoped `act` JWTs, intersecting OpenFGA ReBAC delegation graphs with project-scoped OPA ABAC role matrices, banning `http.send` / `net.lookup_ip_addr` / `opa.runtime` in Rego, and bridging Slack `@mentions` and offline cron jobs.
4. **Post 4 (this post):** Client-first dual-era MCP `2026-07-28` negotiation, 30-second launch pins against dynamic STS churn storms, out-of-band `params._meta` governance verification, and outbound customer-VPC runners with ephemeral `X25519` sealed secrets.

To explore all four posts alongside the interactive D3 Trust Factor simulator in one place, open the **[MCP Security & OAuth2 Starter Pack](/start/mcp-security-oauth2/)**.
