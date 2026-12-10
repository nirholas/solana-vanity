# Security policy

## Reporting a vulnerability

Open a [private security advisory](https://github.com/nirholas/solana-vanity/security/advisories/new).
Do not open a public issue for anything that could expose a user's key.

Expect an acknowledgement within 72 hours.

## What this project promises

| Claim | Enforced by |
| --- | --- |
| The browser grinder never transmits key material. | No `fetch` in the grind path. Check the network tab, or read `src/ui/app.js`. |
| A delegated grind cannot expose your key. | Split-key arithmetic: the remote side holds `a2` and never sees `a1`. Verified locally before any result is shown. |
| A certificate cannot be forged. | Ed25519 signature plus an ML-DSA-65 (FIPS 204) co-signature over a canonical encoding, checked against the issuer's published key ring rather than the key in the document. |
| A certificate cannot attest a lie. | `/api/certify` refuses an address that does not match the claimed pattern, and refuses a split-key certificate whose non-custody equation does not hold. |

## What it does not promise

- **`POST /api/grind` is custodial.** It returns a secret key over the network
  and is disabled unless an operator sets `ALLOW_SERVER_GRIND=1`. Treat any key
  it produces as compromised for anything of value.
- **A certificate is not proof that no copy was kept.** It proves the issuer
  signed a set of facts. Only grinding it yourself, or split-key delegation,
  proves nobody else could hold the key. The certificate names which of those
  applied.
- **An ephemeral attestation key is not an identity.** When `ATTESTATION_SEED`
  is unset the service mints a per-process key, says so in every response, and
  its certificates stop verifying on restart.

## Cryptographic dependencies

Ed25519 point arithmetic, SHA-512, HKDF and PBKDF2 come from
[@noble/curves](https://github.com/paulmillr/noble-curves) and
[@noble/hashes](https://github.com/paulmillr/noble-hashes). The WebAssembly
grind loop uses [curve25519-dalek](https://github.com/dalek-cryptography/curve25519-dalek).
Nothing in this repository implements a cryptographic primitive itself.

<!-- pq-crypto:start -->
## Cryptography and post-quantum readiness

Reviewed 2026-12-10 against NIST FIPS 203 (ML-KEM), FIPS 204 (ML-DSA) and FIPS 205 (SLH-DSA), NIST IR 8547 and NSA CNSA 2.0.

| Area | What this repository uses | Quantum status |
|---|---|---|
| Transport (Node.js) | TLS comes from the OpenSSL bundled with Node: the CLI (`delegate`, `verify`), the MCP server and the HTTP server's outbound `fetch` use Node's defaults. `engines.node` is `^22.20.0 \|\| >=24.5.0`. No TLS verification is disabled in the source. | Node 22.20+ and 24.5+ bundle OpenSSL 3.5, which offers the hybrid X25519MLKEM768 key exchange (X25519 plus ML-KEM-768, FIPS 203) by default. Node 18 and 20 are end of life and bundle OpenSSL 3.0, which cannot negotiate it. |
| Transport (Cloudflare Worker) | `worker/index.js` runs the same Fetch handler on Cloudflare Workers, where inbound TLS is terminated by Cloudflare's edge, not by code in this repository. | Outside this repository's control: the repository configures no TLS parameters for the edge. |
| Key generation | Every secret key and seed is drawn from a CSPRNG: `crypto.getRandomValues` in the grinders, the split-key share, the freshness nonce and the verifiable-grind seeds, `randomBytes` for BIP-39 entropy, `ed25519.utils.randomSecretKey()` for the attestation key, and a 32-byte `start_seed` from `crypto.getRandomValues` handed to the WASM grinder, which derives candidates from it. `Math.random` appears only in the UI for decorative sample text. | Quantum-neutral. Randomness quality is unaffected by quantum computers. |
| Secret key files | `grind --out`, `grind --mnemonic --out` and `delegate --out` write through `src/secret-file.js`, which creates the file with mode 0600 and `fchmod`s an existing one before writing, so the wallet secret is never left world-readable. Tests in `tests/secret-file.test.js` run the real CLI. Secret keys are printed only when the user asks for stdout or `--json`; the server never logs them, and `npm run keygen` prints the attestation seed once to stdout and writes it nowhere. | Not a cryptographic primitive. |
| Certificate signatures | Proof-of-grind certificates (`three-pog/v1`) carry an Ed25519 signature and an ML-DSA-65 (FIPS 204) co-signature over the same canonical bytes. The ML-DSA key is derived from `ATTESTATION_SEED` with HKDF-SHA-256, the keyring at `/.well-known/solana-vanity.json` publishes both public keys, and `verifyProofOfGrind` checks both, with `requirePostQuantum` (CLI `--require-pq`) rejecting a certificate whose co-signature was stripped. Certificates issued before the co-signature still verify. | Post-quantum co-signed. This repository owns both signing and verification. Ed25519 alone is quantum-vulnerable (NIST IR 8547); the ML-DSA-65 signature keeps the certificate unforgeable after it is broken, for verifiers that use the co-signature. |
| Receipt signatures | `three-vanity/v1` receipts (`signReceipt`, `verifyVanityReceipt` in `src/verifiable-grind.js`) carry the same ML-DSA-65 co-signature under a separate FIPS 204 context string, so a receipt signature cannot be replayed as a certificate signature. This server does not issue receipts; the functions are a library API. | Post-quantum co-signed, as above. |
| Solana keys | Wallet keys are Ed25519: the keypair and mnemonic (BIP-39 with SLIP-10 ed25519 derivation, PBKDF2-HMAC-SHA-512 as the standard mandates) grinders, the split-key scheme (an Ed25519 scalar offset, see `docs/protocol-split-key.md`), and the CLI output in Solana CLI format. On-chain signing is unchanged. | Quantum-vulnerable. NIST IR 8547 deprecates EdDSA after 2030 and disallows it after 2035. Account keys can only move to a post-quantum scheme through a Solana protocol change; this repository will follow one when it ships. |
| Key exchange and encryption | None in code. Split-key delegation exchanges public points only, with no shared secret, and this repository contains no ECIES, ECDH, RSA or symmetric-cipher code. The only server-side secret delivery is the optional custodial `POST /api/grind`, which is off unless an operator sets `ALLOW_SERVER_GRIND=1` and returns the key over the caller's TLS session. | Nothing to migrate in code. The custodial endpoint rides on the transport rows above. |
| Hashes | SHA-256 for certificate ids, commitments and BIP-39 checksums, HMAC-SHA-256 for deterministic candidate derivation, SHA-512 inside Ed25519 and PBKDF2-HMAC-SHA-512 for BIP-39. No MD5 or SHA-1. | SHA-256 or stronger keeps its margin against quantum search. |

Dates that apply: NIST IR 8547 (final, October 2026) deprecates quantum-vulnerable signatures and key establishment (RSA, ECDSA, EdDSA, ECDH) after 2030 and disallows them after 2035, and disallows 112-bit symmetric ciphers in 2030. CNSA 2.0 requires quantum-resistant algorithms in new US National Security System acquisitions from 2027-01-01. AES-256 and SHA-256 or stronger keep their security margin against quantum search.

Report a weakness in this section the same way as any other vulnerability. To re-run the scan: `node scripts/pq-scan.mjs <path-to-this-repo>` from [nirholas/three.ws](https://github.com/nirholas/three.ws).
<!-- pq-crypto:end -->
