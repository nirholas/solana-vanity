# Proof-of-grind certificates

> `three-pog/v1`. A signed, offline-verifiable statement about how a vanity
> address was produced.

## What a certificate is

A JSON document, signed with the issuer's long-lived Ed25519 attestation key
and co-signed with ML-DSA-65 (FIPS 204, post-quantum), asserting a set of facts
about one address. Every fact is recomputable, so a
verifier trusts nothing in the document itself.

```json
{
  "protocol": "three-pog/v1",
  "certType": "proof-of-grind",
  "certId": "<sha256 of address, pattern, format and nonce>",
  "address": "AgNH1vfRutFqwyTVj8JxucoeMdhqDri3YLw1eezyGzk1",
  "pattern": { "prefix": "AGN", "suffix": null, "ignoreCase": true },
  "format": "split-key",
  "scheme": "ed25519-split-key/v1",
  "attempts": 2303,
  "difficulty": { "expectedAttempts": 1207, "model": "base58-exact/v2" },
  "rarity": { "score": 1043, "bits": 10.43, "tier": "rare", "tierLabel": "Rare" },
  "freshness": { "nonce": "<32 bytes hex>", "issuedAt": "2026-09-07T06:00:00.000Z" },
  "nonCustody": { "scheme": "ed25519-split-key/v1", "buyerPublicKey": "…", "serverComponent": "…" },
  "network": "solana",
  "keyId": "sv-2ce3736bb2dae06c",
  "signature": "<128 hex chars>",
  "servicePublicKey": "<Base58>",
  "signatureScheme": "ed25519",
  "pqSignature": "<base64, 3309 bytes>",
  "pqPublicKey": "<base64, 1952 bytes>",
  "pqSignatureScheme": "ml-dsa-65"
}
```

## Formats

| `format` | Means |
| --- | --- |
| `keypair` | A raw Ed25519 keypair was ground. |
| `mnemonic` | A BIP-39 phrase was ground; the address is its first derived account. |
| `split-key` | Nobody but the requester could ever hold the key. Carries `nonCustody`. |

The format is part of the signed core, so a certificate cannot claim a stronger
provenance than the grind that produced it.

## What verification checks

`verifyProofOfGrind` returns a per-check audit, not a boolean:

| Check | What it recomputes |
| --- | --- |
| `protocol` | The document declares a supported protocol and type. |
| `address` | Base58 decodes to exactly 32 bytes. |
| `certId` | The id is the hash of the immutable facts plus the freshness nonce. |
| `pattern` | The address actually matches the claimed pattern. |
| `difficulty` | The expected attempts equal what the named model produces. |
| `rarity` | The tier and score equal what the rarity function produces. |
| `freshness` | The issue time is not in the future, and is within any window supplied. |
| `nonCustody` | For split-key grinds, `P1 + a2·B == address`. |
| `signature` | Ed25519 over the canonical encoding of the signed core. |
| `serviceKeyPinned` | The signing key appears in the published key ring. |
| `pqSignature` | ML-DSA-65 over the same canonical bytes, against the key the key ring publishes. |

The last one matters most. Without a pin, a self-signed forgery passes the
signature check: it signed itself. The verifier fetches the key ring from
`/.well-known/solana-vanity.json` and reports `keyringPinned: false` when it
could not, rather than passing quietly.

## Post-quantum co-signature

Ed25519 falls to a large quantum computer, and a certificate is meant to stay
checkable for as long as the address is held. Every certificate therefore also
carries an ML-DSA-65 signature (`pqSignature`) over the exact bytes the Ed25519
signature covers, with the FIPS 204 context string
`three-pog/cert/ml-dsa-65/v1`. The two signatures are independent: forging a
certificate means breaking both.

- **One secret.** The ML-DSA key pair is derived from the Ed25519
  `ATTESTATION_SEED` with HKDF-SHA-256 (info `three-pog/ml-dsa-65/key/v1`), so an
  operator still manages a single seed. The key ring publishes both public
  halves: `publicKeyBase58` and `pqPublicKey` (base64, `pqAlgorithm: "ml-dsa-65"`).
- **Old verifiers keep working.** The Ed25519 fields are unchanged, and the new
  fields are outside the signed core, so a verifier that predates them ignores
  them. A certificate issued before the co-signature existed still verifies here.
- **Pinning.** With a key ring, the co-signature is checked against the ring's
  `pqPublicKey`, not the key the certificate carries. Without a pin it is only
  self-consistent, exactly as the Ed25519 signature is.
- **Downgrade.** Removing `pqSignature` leaves a certificate the Ed25519 check
  still accepts, so a verifier that wants the post-quantum guarantee passes
  `requirePostQuantum: true` (CLI `verify --require-pq`, API body
  `requirePostQuantum`, MCP argument of the same name). A present co-signature
  that fails always fails the certificate. `requirePostQuantum` also fails when a
  key ring is pinned but publishes no `pqPublicKey`, since a self-asserted key
  proves nothing.
- **Receipts.** `three-vanity/v1` receipts (`signReceipt`, `verifyVanityReceipt`)
  carry the same co-signature under the context `three-vanity/receipt/ml-dsa-65/v1`,
  so a certificate signature and a receipt signature cannot be swapped.

Certificates are about 8 KB with the co-signature (ML-DSA-65 signatures are 3309
bytes, public keys 1952).

## Canonical encoding

The signature covers a deterministic serialization of a fixed field list
(`SIGNED_FIELDS`), so key order and whitespace cannot change what was signed. A
field added later is not covered and cannot be smuggled in.

## Freshness and resale

The nonce exists so the same address cannot be sold twice as "freshly ground".
A registry that stores the canonical first certificate for an address can pass
it to the verifier as `opts.canonical`; a second certificate with a different id
or nonce is then flagged.

## Rotation

The key ring is an array. To rotate: publish the new key alongside the old one,
sign new certificates with the new key, and drop the old one once every
certificate signed with it has aged out. Certificates name their `keyId`, so a
verifier resolves the right key without guessing.

## What a certificate cannot prove

That whoever ran the grinder kept no copy. Only grinding it yourself, or
split-key delegation, proves that. The `format` field says which applied, and a
`keypair` certificate from a custodial service is exactly as strong as trusting
that service.
