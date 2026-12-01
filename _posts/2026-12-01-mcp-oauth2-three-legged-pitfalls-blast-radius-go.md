---
layout: post
title: "3-Legged OAuth2 for MCP Servers in Go: 5-State Grant Classification, bad_refresh_token Blast-Radius Isolation, and Least-Privilege Scopes"
date: 2026-12-01 09:00:00 -0800
series: "Building an Enterprise AI Agent Platform in Go"
series_order: 91
mermaid: true
description: "When an AI agent attaches five MCP integrations and one user's 3-legged OAuth refresh token expires (bad_refresh_token), a naive MCP gateway returns HTTP 500 during tools/list—blinding the agent across all four healthy integrations and tripping org-wide circuit breakers. Here is how to build a 5-state domain Grant classifier, principal-scoped surface caches, Vault-owned least-privilege OAuthScope subset pickers, and RFC 8707 / RFC 9728 audience binding in Go."
image: /assets/images/diagrams/go-agents/mcp-oauth2-grant-state-machine-scope-picker.svg
tags: [ai-agents, mcp, oauth2, go, security, architecture, iam, zero-trust]
permalink: /blog/mcp-oauth2-three-legged-pitfalls-blast-radius-go/
faqs:
  - question: "How can one user's expired 3-legged OAuth refresh token break an entire AI agent across unrelated MCP integrations?"
    answer: "Suppose an SRE agent attaches five integrations: PagerDuty, Kubernetes, Prometheus, Linear, and GitHub (where GitHub uses per-user 3-legged OAuth). When User Alice's GitHub refresh token is revoked or expires (returning GitHub's 'bad_refresh_token'), the secret vault cannot mint a fresh access token. If the MCP gateway maps that refresh failure to a generic platform error during tools/list surface construction, buildAgentSurface aborts with HTTP 500—preventing Alice from querying PagerDuty or Kubernetes! Classifying both 'never connected' (USER_TOKEN_NOT_FOUND) and 'refresh failed' (USER_TOKEN_REFRESH_FAILED) into a distinct domain outcome (OutcomeAuthorizationRequired) lets the gateway omit only GitHub from Alice's tool surface, emit an AUTH_REQUIRED reconnect prompt, and serve the remaining four integrations normally."
  - question: "Why must a 3-legged OAuth consent failure never trip an organization-wide MCP circuit breaker or credential park?"
    answer: "In a multi-tenant MCP gateway, shared-secret integrations (such as a deleted org-wide AWS Vault reference) use a process-wide credential park so the gateway stops hammering Vault on every request until an admin repairs the secret binding. However, 3-legged OAuth grants are personal to each user principal. If Alice's missing or expired personal GitHub grant trips the org-wide credential park, the gateway disables GitHub for Bob and Charlie even though their personal OAuth tokens are completely valid."
  - question: "How do you cache MCP tool surfaces on Streamable HTTP without leaking 3-legged OAuth tool availability across users?"
    answer: "Never cache an agent's tool surface by agent_name alone, and never store resolved OAuth bearer tokens inside the cache key or cached surface. Instead, run per-user grant filtering (authorizedIntegrations) BEFORE computing the cache key, include the principal identity (OrgID, TenantID, UserID) plus each authorized integration's CredentialProviderID and SecretRefIDs in agentSurfaceCacheKey, and resolve the fresh per-user OAuth bearer token just-in-time inside the tool execution wrapper (oauthTool.Call)."
  - question: "How do you prevent over-scoped 3-legged OAuth grants and UI scope-description drift in an MCP platform?"
    answer: "Make the secret vault the single authority for the OAuth scope catalog using a structured OAuthScope{Name, Label, Required} schema rather than flat string arrays. When a user clicks Connect, the UI renders Vault's labels directly (with required scopes checked and locked) and passes selected scope names to GET /authorize?scopes=name1&scopes=name2. Vault validates that the selection is a strict subset of configured names (returning 400 SCOPE_NOT_ALLOWED on unknown scopes), force-includes all Required: true scopes, and records the exact requested_scopes on the stored token."
  - question: "Why does the MCP specification forbid OAuth token passthrough, and how do RFC 8707 and RFC 9728 stop Confused Deputy attacks?"
    answer: "Token passthrough occurs when an MCP server accepts an OAuth token minted for a different upstream audience (or when a client forwards a broad token without resource binding) and replays it against downstream APIs. If the MCP server is shared across clients, an attacker can trick it into acting as a Confused Deputy. Under MCP's OAuth 2.1 architecture, the MCP server acts as an OAuth 2.1 Resource Server that publishes Protected Resource Metadata at /.well-known/oauth-protected-resource (RFC 9728), and clients must bind tokens to the exact MCP server URI using the RFC 8707 resource= indicator so the JWT's aud claim is strictly verified on every request."
---

In **[Post 1 of this series](/blog/multi-tenant-mcp-gateway-architecture-security-go/)**, we split our Model Context Protocol (`MCP`) infrastructure into three distinct doors (`/mcp`, `/mcp/gateway`, and `:8084/mcp/internal`) and built a full-tree **OWASP MCP03 Tool Poisoning** quarantine gate.

As soon as your MCP gateway serves real enterprise teams, you encounter the next architectural boss fight: **3-Legged OAuth 2.0 / 2.1 in a multi-user, multi-integration agent runtime.**

When an organization connects shared infrastructure tools (like a read-only Prometheus or a cluster-scoped Kubernetes observer), a shared service principal stored in Vault works fine. But when an agent creates a Linear ticket, comments on a Jira issue, or pushes a GitHub branch, **nobody wants every commit and comment in the company authored by `ai-bot@company.local` using a god-mode service account.** Enterprises want **3-legged OAuth**: the agent acts as a delegate of the signed-in human user, using *that user's* personal OAuth grant.

Implementing 3-legged OAuth across a multi-tenant MCP gateway exposed four production pitfalls that break naive gateways:

| Production Scenario | What a Naive MCP Gateway Does | What Our Production Go Gateway Does |
|---|---|---|
| **User Alice's GitHub refresh token expires (`bad_refresh_token`)** | Returns `500 ResolverFailed` during `tools/list`; aborts the **entire turn** across PagerDuty & K8s | **5-State `Grant` Classifier** maps `USER_TOKEN_REFRESH_FAILED` to `OutcomeAuthorizationRequired`: omits *only* GitHub for Alice, emits `AUTH_REQUIRED`, and runs PagerDuty/K8s |
| **Circuit-breaker / Credential Parking** | Trips an org-wide circuit breaker on Alice's 401, disabling GitHub for Bob & Charlie | Separates personal OAuth consent (never parked) from deleted org Vault refs (`sidecarCredentialPark`, keyed by config fingerprint) |
| **OAuth Scope Consent (`Connect` Flow)** | Always requests the full admin scope list (`repo`, `admin:org`, `workflow`) | **Vault-owned `OAuthScope{Name, Label, Required}`** picker + `/authorize?scopes=` subset validation (`400 SCOPE_NOT_ALLOWED`) |
| **Streamable HTTP Surface Caching** | Caches `tools/list` by `agent_name`, leaking Alice's OAuth tools to Bob | Filters `authorizedIntegrations(ctx)` **before** cache lookup; keys on `(principal, agent, intg_fingerprints)` without caching secret values |

**Key takeaways**

- **"Never connected" and "refresh token expired" require the exact same user action—and must never abort unrelated integrations.** Classify `USER_TOKEN_NOT_FOUND` and `USER_TOKEN_REFRESH_FAILED` into `OutcomeAuthorizationRequired` (`RequiresUserAction() == true`) so one stale 3-legged grant drops only that integration from the user's surface instead of crashing the whole agent turn.
- **Distinguish personal OAuth consent from Vault outages.** If the token resolver itself is unreachable (`OutcomeResolverUnavailable` / `OutcomeResolverFailed`), fail closed and alert SREs—never tell the user *"Please reconnect your GitHub account"* when your internal Vault gRPC link is down.
- **Guard multi-tenant DB lookups when `ownerID` is absent.** Background or system probes without a user principal in `ctx` must short-circuit before hitting tenant-scoped repository queries that panic on `MustGetOwner(ctx)`.
- **Let the secret vault own the `OAuthScope[]` catalog.** Storing `{name, label, required}` in Vault eliminates UI description drift and lets read-only users connect with least-privilege scope subsets.
{: .key-takeaways}

---

![3-Legged OAuth2 for MCP Servers: 5-State Grant Classifier, Blast-Radius Isolation, and Vault-Owned Least-Privilege Scope Selection](/assets/images/diagrams/go-agents/mcp-oauth2-grant-state-machine-scope-picker.svg)

---

## 1. Pitfall #1: How One User's `bad_refresh_token` Took Down Every Agent Surface

Here is the real incident pattern that forced us to redesign our OAuth grant domain model.

An on-call SRE agent has five integrations attached: `pagerduty-prod`, `kubernetes-prod`, `prometheus-prod`, `linear-prod`, and `github-prod`. The first three use shared Vault credentials; `linear-prod` and `github-prod` use 3-legged OAuth (`CredentialProviderID != ""`), where the secret vault stores each user's OAuth access and refresh tokens.

One morning, engineer Alice rotates her GitHub password or revokes old OAuth sessions. Her stored GitHub refresh token is now invalid. When a PagerDuty alert fires and Alice asks the SRE agent *"What pods are crash-looping in `payments-prod`?"*, the MCP gateway builds Alice's tool surface:

1. The gateway loops over the agent's 5 integrations and asks Vault to resolve Alice's OAuth token for `github-prod`.
2. Vault sees Alice's access token is expired, attempts a refresh against GitHub, receives `"bad_refresh_token"`, and returns a structured problem error: `USER_TOKEN_REFRESH_FAILED`.
3. Originally, our gateway only checked for `USER_TOKEN_NOT_FOUND` ("user never clicked Connect"). Because `USER_TOKEN_REFRESH_FAILED` did not match `USER_TOKEN_NOT_FOUND`, it fell through to the default `OutcomeResolverFailed` branch!
4. Treating `OutcomeResolverFailed` as a fatal platform error, `buildAgentSurface` aborted with HTTP `500`—**so Alice could not even query Kubernetes or PagerDuty because her personal GitHub refresh token had expired!**

### The Fix: A 5-State Domain `Grant` Classifier (`pkg/delegatedauth`)

To stop every package from re-interpreting stringly typed Vault errors (and either crashing the whole turn or mislabeling a Vault network outage as *"please reconnect"*), we modeled personal OAuth delegation as an explicit 5-state domain value object:

```go
package delegatedauth

import (
	"context"
	"net/http"
	"strings"
)

// Wire error codes shared with the secret vault.
const (
	// ErrCodeAuthorizationRequired means the principal has never connected this binding.
	ErrCodeAuthorizationRequired = "USER_TOKEN_NOT_FOUND"
	// ErrCodeAuthorizationRefreshFailed means the principal connected this binding
	// before, but the vault can no longer refresh the stored grant (e.g. GitHub
	// "bad_refresh_token"). The user remediation is identical: reconnect.
	// Without this code in IsAuthorizationRequired, one user's expired GitHub
	// grant falls through to OutcomeResolverFailed and aborts the agent's entire
	// multi-integration tool surface!
	ErrCodeAuthorizationRefreshFailed = "USER_TOKEN_REFRESH_FAILED"
	// ErrCodeResolverUnavailable means the token resolver port is not wired.
	ErrCodeResolverUnavailable = "USER_TOKEN_RESOLVER_UNAVAILABLE"
)

type Outcome int

const (
	OutcomeNotRequired           Outcome = iota // Shared secret / no personal OAuth binding
	OutcomeGranted                              // Principal holds a valid access token
	OutcomeAuthorizationRequired                // User must connect or reconnect
	OutcomeResolverUnavailable                  // Token source not configured
	OutcomeResolverFailed                       // Vault or network failed (platform fault)
)

type Binding struct {
	Integration string // e.g. "github-prod"
	Provider    string // e.g. "github"
	ID          string // CredentialProviderID; empty means shared credentials
}

func For(integration, provider, bindingID string) Binding {
	return Binding{
		Integration: strings.TrimSpace(integration),
		Provider:    strings.TrimSpace(provider),
		ID:          strings.TrimSpace(bindingID),
	}
}

func (b Binding) RequiresUserGrant() bool {
	return b.ID != ""
}

type Grant struct {
	outcome Outcome
	token   string
	cause   error
}

func (g Grant) Outcome() Outcome         { return g.outcome }
func (g Grant) Token() string            { return g.token }
func (g Grant) Allowed() bool            { return g.outcome == OutcomeNotRequired || g.outcome == OutcomeGranted }
func (g Grant) RequiresUserAction() bool { return g.outcome == OutcomeAuthorizationRequired }
func (g Grant) Err() error {
	if g.Allowed() {
		return nil
	}
	return g.cause
}

func (b Binding) Authorize(ctx context.Context, source TokenSource) Grant {
	if !b.RequiresUserGrant() {
		return Grant{outcome: OutcomeNotRequired}
	}
	if source == nil {
		return Grant{
			outcome: OutcomeResolverUnavailable,
			cause:   NewProblem("OAuth token resolver unavailable", http.StatusServiceUnavailable, ErrCodeResolverUnavailable),
		}
	}
	token, err := source.Resolve(ctx, ResolveRequest{
		ProviderName: b.Provider,
		BindingID:    b.ID,
	})
	if err != nil {
		if IsAuthorizationRequired(err) {
			return Grant{outcome: OutcomeAuthorizationRequired, cause: err}
		}
		return Grant{outcome: OutcomeResolverFailed, cause: err}
	}
	token = strings.TrimSpace(token)
	if token == "" {
		return Grant{
			outcome: OutcomeAuthorizationRequired,
			cause:   NewProblem("Connect this integration before using its tools", http.StatusUnauthorized, ErrCodeAuthorizationRequired),
		}
	}
	return Grant{outcome: OutcomeGranted, token: token}
}

// IsAuthorizationRequired distinguishes missing or expired personal consent
// from platform resolver outages. Arbitrary upstream 401/403 errors or gRPC
// timeouts must NEVER be mislabeled as missing user consent.
func IsAuthorizationRequired(err error) bool {
	p, ok := ToProblem(err)
	if !ok {
		return false
	}
	return p.ErrCode == ErrCodeAuthorizationRequired || p.ErrCode == ErrCodeAuthorizationRefreshFailed
}
```

Now look at how clean the gateway's surface builder (`authorizedIntegrations`) becomes:

```go
// authorizedIntegrations filters missing or expired user consent BEFORE cache lookup.
// One principal's never-connected or no-longer-refreshable personal grant drops ONLY
// that integration from this surface; it never fails buildAgentSurface for an unrelated
// turn, and it never trips an organization-wide credential park.
func (b *Builder) authorizedIntegrations(ctx context.Context, intgs []Integration) ([]Integration, error) {
	out := make([]Integration, 0, len(intgs))
	source := delegatedauth.FromFetcher(b.oauth)
	for _, intg := range intgs {
		grant := delegatedauth.For(intg.Name, intg.Type, intg.CredentialProviderID).Authorize(ctx, source)
		if grant.RequiresUserAction() {
			// Skip only this integration for this user; PagerDuty/K8s continue!
			continue
		}
		if err := grant.Err(); err != nil {
			// True platform/Vault outage: fail closed so ops alerts fire.
			return nil, fmt.Errorf("authorize integration %s: %w", intg.Name, err)
		}
		out = append(out, intg)
	}
	return out, nil
}
```

---

## 2. Pitfall #2: Why Personal OAuth Consent Must Never Trip Org-Wide Circuit Breakers

In a high-throughput MCP gateway, every Streamable HTTP frame (`initialize`, `tools/list`, `tools/call`) hits the gateway statelessly. If an administrator deletes a shared AWS or Datadog secret in Vault while leaving the integration attached to 20 agents, you do not want every inbound HTTP frame re-querying Vault and re-attempting container warmup for a secret that no longer exists.

To prevent that, we use a process-wide **`credentialPark`** keyed by the integration's org + config fingerprint:
- Unlike a transient Kubernetes capacity cooldown (`sidecarCapacityCooldown`, which uses an exponential backoff TTL), **`sidecarCredentialPark` has no TTL** because retrying a confirmed deleted Vault secret (`IsVaultSecretUnresolved(err) && IsSecretNotFound(err)`) will never succeed until an admin rebinds the credential (changing the fingerprint) or triggers an explicit `Refresh` (`X-Refresh-Id`).

**Here is the critical boundary between shared credentials and 3-legged OAuth:**
- **Shared org credentials (`CredentialProviderID == ""`):** A confirmed `SecretNotFound` parks the `(org, integration, fingerprint)` key across the gateway replica so no turn wastes latency on a dead reference.
- **3-legged personal OAuth (`CredentialProviderID != ""`):** Alice's `USER_TOKEN_NOT_FOUND` or `USER_TOKEN_REFRESH_FAILED` is **strictly personal**. It is filtered before surface cache lookup and **never** touches `sidecarCredentialPark` or marks the integration unavailable in PostgreSQL—so Bob and Charlie continue using the integration without interruption.

### The Multi-Tenant Middleware Trap: Longest-Prefix Matching & Missing `ownerID` Guards

When `tools/call` executes, the gateway's OAuth wrapper (`oauthTool.Call` and `OAuthTokenMiddleware`) must map a namespaced tool call (like `github-enterprise_create_pull_request`) back to its owning integration (`github-enterprise`, not `github`) and inject the user's bearer token into `ctx`.

Two defensive rules prevented production panics and misrouted tokens here:
1. **Longest-Prefix Matching (`integration.Name + "_"`):** If a workspace has both `github` and `github-enterprise` integrations, naive `strings.HasPrefix` on the first match will inject `github`'s OAuth token into a `github-enterprise_list_repos` call! Always match on `prefix := intg.Name + "_"` and pick the **longest matching prefix**.
2. **Short-Circuiting When `ownerID` Is Absent from `ctx`:** In a multi-tenant repository layer where `registry.List(ctx)` automatically applies an `OwnerScope` that calls `MustGetOwner(ctx)` (and panics if no user principal is in `ctx`), any background health probe or system turn without an owner in `ctx` will panic if the OAuth middleware blindly lists integrations. Checking `ownerID, err := authutil.GetOwner(ctx); if err != nil { return nil, nil }` at the top of `cachedIntegrations` makes unauthenticated/system turns safe by construction.

---

## 3. Pitfall #3: Surface Cache Bleed Across Principals on Streamable HTTP

Because MCP over Streamable HTTP sends separate HTTP POST requests for `initialize`, `tools/list`, `resources/list`, and each `tools/call`, rebuilding provider catalogs and re-querying Vault on every frame adds hundreds of milliseconds of overhead per turn.

Adding a bounded 30-second `singleflight` + TTL `surfaceCache` solves the latency problem, **provided you obey three caching invariants**:

1. **Authorize *Before* Cache Lookup:** Always run `intgs, err = b.authorizedIntegrations(ctx, intgs)` *before* computing `agentSurfaceCacheKey`. The cache stores tool declarations, **never** user consent.
2. **Include Principal Identity + Model Contract in the Cache Key:**
   ```go
   // agentSurfaceCacheKey fingerprints the principal, the agent, the target LLM's
   // schema contract (OpenAI vs. non-OpenAI), and the authorized integration list.
   // SecretRefIds and CredentialProviderId are included; raw secret values are NEVER included.
   func agentSurfaceCacheKey(
       principal Principal,
       agent AgentInfo,
       intgs []Integration,
       sessionBound bool,
   ) string
   ```
   Why include `RuntimeModelProvider` (`model=openai` vs. `model=anthropic`) in the cache key? Because as we saw in [Post 1](/blog/multi-tenant-mcp-gateway-architecture-security-go/), `providerSchemaGate` drops untyped schema nodes for OpenAI while keeping them for Anthropic. If an operator switches an agent's model from Claude to GPT, reusing the cached Claude surface would send an untyped schema to OpenAI and trigger a `400 MODEL_ERROR`!
3. **One-Read Refresh IDs (`X-Refresh-Id`):** When an operator clicks **Refresh** in the UI after rotating a secret, every MCP frame of that discovery carries one UUID in `X-Refresh-Id` (capped at `128` bytes to prevent cache-key memory exhaustion). The first frame (cache miss) clears `sidecarCredentialPark`, bypasses any 30s launch pin, and reads Vault fresh; subsequent frames sharing that `X-Refresh-Id` reuse the fresh surface so discovery costs **one** Vault read, not one per JSON-RPC frame.

---

## 4. Pitfall #4: All-or-Nothing 3-Legged OAuth Scopes & UI Description Drift

Historically, when an administrator registered a 3-legged OAuth credential provider (such as GitHub or Slack) via API or Helm, they configured a flat list of OAuth scopes:

```yaml
# Legacy anti-pattern: flat string array forced on every user
scopes:
  - "read:user"
  - "read:org"
  - "repo"
  - "workflow"
```

When a user clicked **Connect**, the platform always requested that entire list from the IdP. An engineer or auditor who only needed the agent to read organization metadata (`read:org`) was forced to grant full repository write access (`repo` and `workflow`). Worse, if the web UI tried to maintain its own human-readable dictionary explaining what each scope meant, that UI catalog inevitably drifted from the scopes the secret vault actually requested.

### The Solution: Vault-Owned `OAuthScope[]` Catalog & `/authorize?scopes=` Subset Validation

We solved both problems by making the secret vault the **sole owner of the structured scope catalog**:

```go
// OAuthScope is owned by the secret vault and returned on CredentialProvider metadata.
type OAuthScope struct {
	Name     string `json:"name"`     // IdP scope string, e.g. "repo"
	Label    string `json:"label"`    // Plain-English UI explanation
	Required bool   `json:"required"` // Always requested; locked checked in the UI picker
}
```

The end-to-end least-privilege flow works in four steps:

```mermaid
flowchart LR
  Admin["Admin / Helm"] -->|"OAuthScope[] (name, label, required)"| Vault["Secret Vault (Scope Authority)"]
  User["User Clicks Connect"] --> Picker["UI Scope Picker (renders Vault labels)"]
  Picker -->|"GET /authorize?scopes=read:org"| Validate["Vault Subset Validator"]
  Validate -->|"Forces required:true · 400 on unknown"| State["OAuthState.requested_scopes"]
  State --> IdP["IdP OAuth Consent Screen"]
  IdP --> Callback["Token Exchange & Store"]
  Callback -->|"Persists requested_scopes on secret"| Stored["Stored User OAuth Token"]
```

1. **Zero UI Catalog Drift:** The Connect dialog renders `CredentialProviderInfo.scopes` directly from Vault. If all configured scopes have `required: true` (zero optional scopes), `needsPicker` is `false` and Connect redirects in one click with zero extra cognitive load.
2. **Strict Subset Validation at `/authorize`:** When the user selects a subset of optional scopes and calls `GET /v1/credential-providers/{name}/authorize?scopes=read:org`:
   - An empty `scopes` query parameter defaults to the full configured catalog (backward compatible).
   - A non-empty list must be a subset of the provider's configured scope `name`s; any unknown scope name fails immediately with **`400 SCOPE_NOT_ALLOWED`**.
   - Every scope marked `required: true` is automatically force-included by Vault on the server side so a modified client request can never strip required identity scopes (like `read:user` or `openid`).
3. **Honest Grant Recording:** `OAuthState` records the exact `requested_scopes` slice and writes those requested scope names onto the stored token secret upon callback exchange—never falsely claiming the user granted the full admin catalog.

---

## 5. Where Our Architecture Still Needs Hardening (OAuth 2.1 RFC 8707, RFC 9728, RFC 9207 & CIMD)

As the MCP authorization specification converges on **OAuth 2.1**, three protocol-level controls are essential for any team operating remote MCP servers and gateways:

1. **Stopping Token Passthrough with RFC 8707 (Resource Indicators) & RFC 9728 (Protected Resource Metadata):**
   The MCP specification explicitly forbids **Token Passthrough**—an MCP server must never accept an OAuth token minted for a different service and replay it downstream, because doing so lets a malicious client use the MCP server as a **Confused Deputy**. Under MCP's OAuth 2.1 profile:
   - Every MCP HTTP server must publish **OAuth 2.0 Protected Resource Metadata (RFC 9728)** at `/.well-known/oauth-protected-resource`, declaring its canonical `resource` URI and trusted `authorization_servers`.
   - Clients must pass the **RFC 8707 `resource=` parameter** (e.g., `resource=https://mcp.example.com/mcp/gateway`) during authorization and token exchange so the resulting access token carries an `aud` claim cryptographically bound to that exact MCP endpoint.
2. **Preventing Authorization Server Mix-Up Attacks with RFC 9207 (`iss` Validation):**
   When an MCP vault or gateway supports multiple tenant OIDC / OAuth identity providers (Okta, Entra ID, AWS Cognito, GitHub, Keycloak), an attacker can initiate an authorization flow against IdP A and replay the callback against the endpoint expecting IdP B. Validating the **RFC 9207 `iss` query parameter** on the OAuth callback against the expected provider issuer *before* redeeming the authorization code prevents IdP mix-up attacks.
3. **Adopting Client ID Metadata Documents (`CIMD`) Ahead of Dynamic Client Registration (`DCR`) Sunset:**
   Open, unauthenticated Dynamic Client Registration (`RFC 7591`) has proven to be a major SSRF and redirect-URI spoofing vector across early MCP servers. Transitioning new MCP OAuth clients to **Client ID Metadata Documents (`CIMD`)**—where the `client_id` is an HTTPS URL hosting a verifiable metadata document—and binding client credentials to their minting issuer eliminates unauthenticated registration abuse.

In **[Post 3 of this series](/blog/oauth2-token-exchange-rfc8693-openfga-ai-agents/)**, we tackle what happens after a user authenticates: **why you should never hand a user's raw OAuth token to an autonomous background agent**, and how to combine **OAuth 2.0 Token Exchange (RFC 8693)** with **OpenFGA Relationship-Based Access Control (ReBAC)** across Slack mentions and scheduled cron jobs.
