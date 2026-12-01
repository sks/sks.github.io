---
layout: post
title: "Why gocloud.dev/secrets (Keeper) Is the Wrong Abstraction for Database Envelope Encryption in Go"
date: 2026-11-29 09:00:00 -0800
mermaid: true
description: "When building a multi-cloud database secret vault in Go (AWS KMS, Azure Key Vault, GCP KMS), reaching for gocloud.dev/secrets (driver.Keeper) looks tempting. Inspecting the driver source reveals three structural flaws for row-level storage: no per-call AAD binding (enabling cross-row ciphertext substitution), whole-payload 4 KB KMS calls with no GenerateDataKey/DEK, and a lossy error taxonomy. Here is the source audit and the per-row DEK + AES-256-GCM AAD sealer that replaces it."
image: /assets/images/diagrams/go-agents/gocloud-keeper-vs-per-row-dek-envelope.svg
tags: [go, security, cryptography, kms, aws, azure, gcp, architecture, opentelemetry]
permalink: /blog/gocloud-secrets-keeper-vs-database-envelope-encryption-go/
faqs:
  - question: "What does gocloud.dev/secrets Keeper.Encrypt actually do under the hood?"
    answer: "In gocloud.dev/secrets (inspected at v0.40.0), driver.Keeper is a whole-payload encryption wrapper, not a Data Encryption Key (DEK) envelope generator. Calling Keeper.Encrypt(ctx, plaintext) sends the entire plaintext over the network to the cloud KMS (for example, kms.Encrypt in secrets/awskms/kms.go, capped at 4 KB by AWS KMS, or RSA-OAEP-256 asymmetric payload encryption in secrets/azurekeyvault/akv.go). It never calls GenerateDataKey."
  - question: "Why can't gocloud.dev/secrets prevent cross-row ciphertext substitution in a database table?"
    answer: "To prevent an attacker with database write access from copying an encrypted blob from Row A (for example, an admin's credential) into Row B (a row the attacker can read), the cipher's Additional Authenticated Data (AAD) and KMS EncryptionContext must bind each ciphertext to its exact (table, column, row_id) tuple on every call. gocloud's driver.Keeper interface only accepts Encrypt(ctx, []byte) and Decrypt(ctx, []byte) with no AAD parameter; AWS EncryptionContext is fixed once at OpenKeeper time via static URL query parameters."
  - question: "How does true envelope encryption work across AWS KMS, Azure Key Vault, and GCP KMS in Go?"
    answer: "Each row (or secret write) generates a fresh 256-bit Data Encryption Key (DEK): on AWS KMS via kms.GenerateDataKey, and on Azure Key Vault or GCP KMS by generating 32 bytes from crypto/rand and wrapping them via WrapKey / Encrypt with the row's (table, column, row_id) binding as the KMS encryption context or AAD. The application then encrypts the arbitrary-length secret locally using AES-256-GCM with the same canonical row binding as the GCM AAD, zeroes the plaintext DEK in memory, and stores the wrapped DEK alongside the GCM ciphertext."
  - question: "Why does error taxonomy matter when migrating a database vault to envelope encryption?"
    answer: "During a dual-format migration where rows are lazily upgraded from a legacy v0 cipher to v1 KMS envelope encryption, a read path must distinguish between 'KMS definitively answered that the wrapped key is invalid (ErrInvalidWrappedKey -> fall back to legacy v0)' and 'KMS timed out or is unreachable (fail closed immediately; never fall back)'. gocloud maps provider errors into six broad gcerrors codes (such as InvalidArgument) and its v1 AWS KMS decrypt path does not even propagate ctx cancellation."
  - question: "When is gocloud.dev/secrets actually the right choice?"
    answer: "gocloud.dev/secrets is a great fit when you need to encrypt or decrypt a small static configuration file or single blob (< 4 KB) at application startup using a single cloud key URL scheme, where per-row identity binding and high-QPS row reads do not apply."
---

During a code review for a multi-cloud credential vault in Go—a service that stores thousands of encrypted tenant credentials in PostgreSQL backed by AWS Key Management Service (`KMS`), Azure Key Vault, or Google Cloud KMS—a natural question came up:

> *"Why are we writing a 300-line `KeyProvider` and AES-256-GCM envelope sealer? Go Cloud Development Kit (`gocloud.dev/secrets`) already supports AWS KMS, Azure Key Vault, and GCP KMS behind one `secrets.Keeper` interface. Can't we just piggyback on `gocloud.dev`?"*

We love deleting custom code in favor of standard open-source libraries ([as we did with `mvdan.cc/sh` and `tidwall/gjson`](/blog/cache-aware-context-compaction-kv-cache-ccr/)). So instead of guessing, we opened the `gocloud.dev@v0.40.0/secrets` source tree (`driver/driver.go`, `awskms/kms.go`, `azurekeyvault/akv.go`, and `gcpkms/kms.go`) and evaluated it line by line against our vault's security requirements.

The verdict was unambiguous: **using `gocloud.dev/secrets` (`Keeper`) for row-level database secret storage would silently strip per-row cryptographic binding (allowing cross-row ciphertext copy attacks), break on any credential payload larger than `4 KB`, and make zero-downtime dual-format migrations unsafe.**

If you are building credential storage, multi-tenant token vaults, or encrypted database columns in Go, here is what `gocloud.dev/secrets` actually does under the hood, why whole-payload encryption is the wrong primitive for database rows, and the exact Go architecture (`KeyProvider` + per-row `Binding` + local AES-256-GCM) that gets multi-cloud envelope encryption right.

**Key takeaways**

- **`gocloud.dev/secrets` is whole-payload KMS encryption, not DEK envelope encryption.** `Keeper.Encrypt(ctx, plaintext)` sends your entire secret over the network to `kms.Encrypt` (`awskms/kms.go:285`). There is no `GenerateDataKey` call anywhere in the package, which means you hit AWS KMS's hard **`4 KB` payload cap** (and Azure Key Vault's default `RSA-OAEP-256` asymmetric block size cap) and pay a KMS network round-trip for the full payload.
- **No per-call `AAD` means no protection against cross-row ciphertext substitution.** `driver.Keeper` has only `Encrypt(ctx, []byte)` and `Decrypt(ctx, []byte)`. Because `EncryptionContext` is fixed once at `OpenKeeper` startup, an attacker who copies an encrypted blob from `row_id = A` (`tenant-admin`) into `row_id = B` (`attacker-row`) can trick the service into decrypting `Row A`'s secret.
- **Dual-format migrations need an exact distinction between *"invalid key"* and *"KMS outage"*.** Collapsing KMS errors into `gcerrors.InvalidArgument`—combined with `awskms` v1 dropping `ctx` on `k.client.Decrypt` (`kms.go:274`)—makes fallback logic brittle.
- **Borrow `gocloud`'s URL opener shape (`awskms://...`), not its `Keeper` primitive.** A 3-method `KeyProvider` (`NewDataKey`, `Unwrap`, `Tag`) paired with a canonical `(table, column, row_id)` `Binding` gives you clean multi-cloud config *and* mathematical row isolation.
{: .key-takeaways}

---

![Architectural comparison between gocloud.dev/secrets Keeper and a Per-Row DEK + AES-256-GCM AAD Envelope Sealer in Go](/assets/images/diagrams/go-agents/gocloud-keeper-vs-per-row-dek-envelope.svg)

---

## What `gocloud.dev/secrets` (`Keeper`) Actually Is in the Source

When engineers hear that a library provides *"portable cloud secret encryption backed by AWS KMS, Azure Key Vault, and GCP KMS,"* they often assume it implements **Envelope Encryption**: asking KMS to mint or wrap a 32-byte Data Encryption Key (`DEK`) and encrypting the payload locally with `AES-256-GCM`.

Inspecting `gocloud.dev@v0.40.0/secrets` shows that `Keeper` is a completely different primitive:

| Driver File in `gocloud.dev@v0.40.0` | What `Keeper.Encrypt(ctx, plaintext)` Calls | Per-Call AAD / Context Support | Payload Size Limit |
|---|---|---|---|
| `secrets/driver/driver.go` | `Encrypt(ctx context.Context, plaintext []byte) ([]byte, error)` | **None** in interface signature | Driver-dependent |
| `secrets/awskms/kms.go:285–305` | `kms.Encrypt(Plaintext: plaintext, EncryptionContext: k.opts.EncryptionContext)` | **Static only** (parsed once at `OpenKeeper` from URL `?context_k=v`) | **4,096 bytes (`4 KB`)** AWS KMS API limit |
| `secrets/azurekeyvault/akv.go:220–232` | `client.Encrypt(Algorithm: RSA-OAEP-256, Value: plaintext)` | **None** | **~190 bytes** (for 2048-bit RSA-OAEP-256 key!) |
| `secrets/gcpkms/kms.go:167–172` | `client.Encrypt(Plaintext: plaintext)` | **None** (`AdditionalAuthenticatedData` field omitted!) | 64 KiB |

Look at `secrets/azurekeyvault/akv.go` and `secrets/awskms/kms.go`. Not only is there zero `GenerateDataKey` call in the AWS driver, the Azure driver defaults to **asymmetric `RSA-OAEP-256` encryption of the payload itself**. The moment a user stores a 2.5 KB Kubernetes `kubeconfig`, a TLS certificate chain, or an OAuth token bundle in your vault, whole-payload KMS encryption explodes.

---

## The Three Structural Blockers for Database Secret Storage

### 1. The Cross-Row Ciphertext Substitution Attack (Why Static `EncryptionContext` Fails)

In a multi-tenant database table (`credentials`), every row holds an encrypted column (`secret_blob`) alongside metadata columns (`id`, `tenant_id`, `owner_id`).

Suppose a flaw—a SQL injection in a reporting endpoint, a compromised low-privilege DB role, or a faulty migration script—lets an attacker overwrite `secret_blob` in their own row (`row_id = "row-attacker"`) with the `secret_blob` bytes copied from another tenant's row (`row_id = "row-victim"`).

If you encrypted both rows using a single `gocloud.dev` `Keeper` opened at server startup:

```go
// Opened once at server startup with a static context
keeper, err := secrets.OpenKeeper(ctx, "awskms://arn:aws:kms:us-west-2:111122223333:key/mrk-123?context_service=vault")
```

then both `row-victim` and `row-attacker` were encrypted with the exact same static `EncryptionContext: {"service": "vault"}`. When the attacker calls your API to read `row-attacker`, your server runs `keeper.Decrypt(ctx, row.SecretBlob)`, **AWS KMS sees a valid `{"service": "vault"}` context, and your server hands `row-victim`'s plaintext secret to the attacker.** Even worse, AWS CloudTrail logs `{"service": "vault"}` on every `Decrypt` event, giving forensics zero indication of *which database row* was decrypted.

Could you work around this by calling `secrets.OpenKeeper` with a fresh `?context_row_id=<uuid>` URL on every database read and write? No—`OpenKeeper` constructs a new cloud SDK client and session per call; calling it thousands of times per second across database rows is an anti-pattern.

### 2. Why True Envelope Encryption Uses Per-Row DEKs + Dual AAD Binding

In a proper envelope sealer, the Master Key (Customer Managed Key / `KEK` in KMS) **never touches the secret payload**. Instead, it wraps a per-row 256-bit Data Encryption Key (`DEK`), and the canonical row identity:

```go
type Binding struct {
	Table  string // e.g. "credentials"
	Column string // e.g. "secret_blob"
	RowID  string // e.g. "01934e8a-7c1b-7000-8000-123456789abc"
}

// CanonicalAAD returns deterministic length-prefixed bytes for AES-256-GCM AAD:
// "v1|table=credentials|column=secret_blob|row_id=01934e8a-..."
func (b Binding) CanonicalAAD() []byte { ... }

// EncryptionContext returns the exact key-value map for Cloud KMS (CloudTrail-visible)
func (b Binding) EncryptionContext() map[string]string {
	return map[string]string{
		"table":  b.Table,
		"column": b.Column,
		"row_id": b.RowID,
	}
}
```

is cryptographically bound at **two independent layers** on every `Seal` and `Open`:

1. **At the Cloud KMS layer (`KEK → DEK`):**
   - **AWS KMS:** Calls `kms.GenerateDataKey` with `KeySpec: AES_256` and `EncryptionContext: binding.EncryptionContext()`. AWS KMS returns a 32-byte plaintext DEK and the KMS-wrapped DEK ciphertext bound to that exact `row_id` (and records `"row_id": "01934e8a-..."` in CloudTrail!).
   - **GCP KMS:** Generates 32 bytes from `crypto/rand`, and calls `kms.Encrypt` with `AdditionalAuthenticatedData: binding.CanonicalAAD()`.
   - **Azure Key Vault:** Because Azure Key Vault's `WrapKey` / `UnwrapKey` API does not accept an AAD map on key-wrap operations, our Azure provider generates a 32-byte random master DEK (`mDEK`), wraps `mDEK` with Azure `WrapKey(RSA-OAEP-256)`, and derives the actual per-row AES-256-GCM key via **`HKDF-SHA256(secret = mDEK, info = binding.CanonicalAAD())`**—guaranteeing that unwrapping `mDEK` under the wrong `Binding` derives a completely different AES key!
2. **At the Local Go `AES-256-GCM` layer (`DEK → Payload`):**
   - We seal the arbitrary-length plaintext (`10 bytes` or `10 MB`) in-process using `cipher.NewGCM` with a 12-byte CSPRNG nonce and **`additionalData = binding.CanonicalAAD()`**, then immediately zero-ize the plaintext DEK slice (`clear(dek)` in a `defer`) before returning.

```mermaid
sequenceDiagram
    participant App as Go Vault Service
    participant KMS as Cloud KMS (AWS / Azure / GCP)
    participant GCM as Local crypto/cipher (AES-256-GCM)
    participant DB as PostgreSQL (credentials)

    Note over App: Seal(ctx, plaintext, Binding{table, col, row_id})
    App->>KMS: NewDataKey(ctx, Binding.EncryptionContext)
    KMS-->>App: plaintextDEK (32B in RAM) + wrappedDEK
    App->>GCM: gcm.Seal(nonce, plaintext, AAD=Binding.CanonicalAAD())
    GCM-->>App: ciphertext + 16B GCM auth tag
    App->>App: defer clear(plaintextDEK) (zero RAM)
    App->>DB: Store [Magic|Ver|ProviderTag|WrappedDEK|Nonce|Ciphertext|Tag]
```

Now look at what happens if an attacker copies `Row A`'s envelope blob into `Row B`:
1. When the service calls `Open(ctx, blob, RowB_Binding)`, Cloud KMS rejects `Unwrap(wrappedDEK, RowB_Context)` because the wrapped DEK was sealed under `RowA_Context`—and CloudTrail logs the failed attempt against `Row B`!
2. Even if a provider lacked KMS-level context, local `gcm.Open(nonce, ciphertext, RowB_AAD)` fails the 128-bit GHASH authentication tag check in nanoseconds before a single byte of plaintext is returned.

---

### 3. Why Dual-Format Migrations Need a High-Fidelity Error Taxonomy

When you upgrade an existing production vault from a legacy row-encryption format (`v0`) to KMS envelope encryption (`v1`), you rarely take a maintenance window to rewrite a million rows offline. Instead, you deploy **dual-format reads with lazy write-upgrade**:

- Every envelope begins with a 4-byte header: `[0x53, 0x47, version=0x01, providerTag]` (`0x01 = AWS KMS`, `0x02 = Azure Key Vault`, `0x03 = GCP KMS`).
- Furthermore, you need a clean distinction in your `KeyProvider.Unwrap` contract:

```go
// ErrInvalidWrappedKey means the KMS service was reached and definitively
// rejected the wrapped key or encryption context (an answer, not an outage).
var ErrInvalidWrappedKey = errors.New("envelope: kms rejected wrapped data key")

type KeyProvider interface {
	Tag() ProviderTag
	NewDataKey(ctx context.Context, binding Binding) (plainDEK []byte, wrappedDEK []byte, err error)
	Unwrap(ctx context.Context, wrappedDEK []byte, binding Binding) (plainDEK []byte, err error)
}
```

Why is separating `ErrInvalidWrappedKey` (*"KMS answered: this ciphertext/context is invalid"*) from transient network/throttling errors (*"KMS is unreachable or rate-limited"*) so important?
- If `Unwrap` returns a network timeout or HTTP 503 throttling error, the vault **must fail closed** and return `503 Service Unavailable`. It must **never** treat a KMS outage as permission to fall back to a legacy decrypt path or mark a key corrupt.
- In `gocloud.dev/secrets`, errors are collapsed into six coarse `gcerrors` codes (`InvalidArgument`, `NotFound`, `Internal`, etc.), forcing fragile `ErrorAs` type-sniffing against each vendor SDK. Worse, during our audit of `gocloud.dev@v0.40.0/secrets/awskms/kms.go:274`, we found that the v1 AWS KMS path calls `k.client.Decrypt(params)` **without passing `ctx`** (`DecryptWithContext` was omitted), meaning request deadlines and context cancellations are ignored when AWS KMS hangs!

---

## The Pragmatic Middle Path: Borrow `gocloud`'s URL Scheme, Not Its `Keeper`

There *is* one idea in `gocloud.dev` worth stealing: **URL-scheme provider selection**.

Instead of littering your application configuration with provider enums and three mutually exclusive sets of environment variables (`AWS_KMS_KEY_ARN`, `AZURE_KEYVAULT_URL`, `GCP_KMS_KEY_NAME`), we register our `KeyProvider` implementations behind a single URL opener:

```text
VAULT_ENCRYPTION_PROVIDER=awskms://arn:aws:kms:us-west-2:111122223333:key/mrk-abcd1234
VAULT_ENCRYPTION_PROVIDER=azurekeyvault://acme-prod-kv.vault.azure.net/keys/vault-kek
VAULT_ENCRYPTION_PROVIDER=gcpkms://projects/acme-prod/locations/us-west1/keyRings/vault/cryptoKeys/kek
```

At startup:
1. `envelope.OpenKeyProvider(ctx, os.Getenv("VAULT_ENCRYPTION_PROVIDER"))` parses the URL scheme and constructs the matching `KeyProvider`.
2. **Startup Self-Check (`VerifyRoundTrip`):** Before the HTTP/gRPC server accepts traffic, the sealer runs a mandatory in-memory canary: it mints a data key with `Binding{Table: "__healthcheck__", Column: "canary", RowID: "startup"}`, seals 32 random bytes, unwraps the key, verifies the plaintext matches, and verifies that opening the same blob with `RowID: "wrong-row"` **fails** with an authentication error. If the IAM role lacks `kms:GenerateDataKey` or `kms:Decrypt`, the pod fails fast at boot rather than on the first customer write.
3. **Native OpenTelemetry Metrics:** Every `NewDataKey` and `Unwrap` call records latency histograms and error-class counters directly via `go.opentelemetry.io/otel` (avoiding `gocloud.dev`'s deprecated OpenCensus views).

---

## Bonus Hygiene Lesson: Delete Dead Scaffolding Holding Hardcoded Keys

One final real-world footnote from the audit that triggered this post: the reason an engineer thought our repository *"already used `gocloud.dev/secrets`"* was a 10-line function in an adjacent binary's `main.go` left over from a three-year-old prototype:

```go
// DEAD SCAFFOLDING: opened a hardcoded localsecrets base64key:// at startup and immediately closed it!
randomKeyKeeper, err := cdksecrets.OpenKeeper(ctx, serverOption.SecretsURL)
if err != nil {
	return nil, err
}
return func() { _ = randomKeyKeeper.Close() }, nil
```

That `randomKeyKeeper` was never called anywhere in the codebase—yet because `serverOption.SecretsURL` defaulted to a hardcoded `base64key://...` literal for local dev, it tripped every static secret scanner and misled developers into thinking `gocloud.dev/secrets` was our production encryption standard. We deleted the dead scaffolding and documented the `KeyProvider` contract in its place.
