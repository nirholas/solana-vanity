/**
 * The ML-DSA-65 co-signature on proof-of-grind certificates: it round-trips,
 * every tampering is caught, certificates without it (issued before it existed)
 * still verify, and a verifier can insist on it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { ed25519 } from '@noble/curves/ed25519.js';
import bs58 from 'bs58';

import {
	buildCertificateCore, signCertificate, verifyProofOfGrind, verifyCertificatePostQuantumSignature,
	canonicalCertBytes, PQ_SIGNATURE_SCHEME,
} from '../src/proof-of-grind.js';
import {
	derivePostQuantumKeys, postQuantumSign, postQuantumVerify, toBase64, fromBase64,
	ML_DSA_65_PUBLIC_KEY_BYTES, ML_DSA_65_SIGNATURE_BYTES,
} from '../src/pq-signature.js';
import {
	signReceipt, verifyReceiptPostQuantumSignature, verifyVanityReceipt, canonicalReceiptBytes,
} from '../src/verifiable-grind.js';
import { publicKeyring } from '../server/keys.mjs';

const SEED = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const OTHER_SEED = Uint8Array.from({ length: 32 }, (_, i) => 200 - i);
const NOW = Date.parse('2026-12-10T12:00:00Z');

function issue(seed = SEED, extra = {}) {
	const address = bs58.encode(ed25519.getPublicKey(Uint8Array.from({ length: 32 }, (_, i) => 90 + i)));
	const core = buildCertificateCore({
		address,
		pattern: { prefix: address.slice(0, 1), suffix: '', ignoreCase: false },
		format: 'keypair',
		attempts: 58,
		issuedAt: new Date(NOW).toISOString(),
	});
	return signCertificate({ core, signingSeed: seed, keyId: 'sv-test', ...extra });
}

function ringFor(seed, { withPq = true } = {}) {
	return [{
		keyId: 'sv-test',
		publicKeyBase58: bs58.encode(ed25519.getPublicKey(seed)),
		algorithm: 'ed25519',
		...(withPq ? { pqAlgorithm: PQ_SIGNATURE_SCHEME, pqPublicKey: toBase64(derivePostQuantumKeys(seed).publicKey) } : {}),
	}];
}

const check = (result, id) => result.checks.find((c) => c.id === id);
const verify = (cert, opts = {}) => verifyProofOfGrind(cert, { now: NOW, ...opts });

test('a signed certificate carries a well-formed ML-DSA-65 co-signature', () => {
	const cert = issue();
	assert.equal(cert.pqSignatureScheme, 'ml-dsa-65');
	assert.equal(fromBase64(cert.pqSignature).length, ML_DSA_65_SIGNATURE_BYTES);
	assert.equal(fromBase64(cert.pqPublicKey).length, ML_DSA_65_PUBLIC_KEY_BYTES);
	assert.equal(cert.signatureScheme, 'ed25519', 'the classical signature is untouched');
	assert.equal(verifyCertificatePostQuantumSignature(cert), true);
});

test('the ML-DSA key is derived from the attestation seed: stable per seed, different across seeds', () => {
	const a = derivePostQuantumKeys(SEED).publicKey;
	assert.deepEqual(derivePostQuantumKeys(SEED).publicKey, a);
	assert.notDeepEqual(derivePostQuantumKeys(OTHER_SEED).publicKey, a);
	assert.deepEqual(derivePostQuantumKeys(SEED).publicKey, a, 'the one-entry cache must not serve a stale key');
});

test('a fully valid certificate verifies, with both signature checks passing', () => {
	const result = verify(issue(), { keyring: ringFor(SEED) });
	assert.equal(result.valid, true, JSON.stringify(result.checks.filter((c) => !c.pass)));
	assert.equal(check(result, 'signature').pass, true);
	assert.equal(check(result, 'pqSignature').pass, true);
	assert.match(check(result, 'pqSignature').detail, /published issuer key/);
});

test('tampering with a signed field fails the Ed25519 and the ML-DSA check', () => {
	const cert = { ...issue(), attempts: 1 };
	const result = verify(cert, { keyring: ringFor(SEED) });
	assert.equal(result.valid, false);
	assert.equal(check(result, 'signature').pass, false);
	assert.equal(check(result, 'pqSignature').pass, false);
});

test('a corrupted co-signature fails even when the Ed25519 signature is intact', () => {
	const cert = issue();
	const raw = fromBase64(cert.pqSignature);
	raw[100] ^= 1;
	const result = verify({ ...cert, pqSignature: toBase64(raw) }, { keyring: ringFor(SEED) });
	assert.equal(check(result, 'signature').pass, true);
	assert.equal(check(result, 'pqSignature').pass, false);
	assert.equal(result.valid, false);
});

test('malformed co-signature fields are a failed check, never an exception', () => {
	const cert = issue();
	for (const bad of [{ pqSignature: 'not base64!' }, { pqSignature: '' }, { pqPublicKey: 'AAAA' }, { pqSignatureScheme: 'ml-dsa-44' }]) {
		const result = verify({ ...cert, ...bad });
		assert.equal(check(result, 'pqSignature').pass, false, JSON.stringify(Object.keys(bad)));
	}
});

test('a certificate co-signed under an attacker key is rejected against the published key', () => {
	const real = issue();
	const attacker = postQuantumSign(canonicalCertBytes(real), OTHER_SEED);
	const forged = { ...real, pqSignature: attacker.signature, pqPublicKey: attacker.publicKey };
	assert.equal(verifyCertificatePostQuantumSignature(forged), true, 'self-consistent on its own');
	const result = verify(forged, { keyring: ringFor(SEED) });
	assert.equal(check(result, 'pqSignature').pass, false);
	assert.equal(result.valid, false);
});

test('a pinned ML-DSA key can be supplied directly without a keyring', () => {
	const cert = issue();
	const good = verify(cert, { servicePublicKey: cert.servicePublicKey, pqPublicKey: cert.pqPublicKey });
	assert.equal(check(good, 'pqSignature').pass, true);
	const other = toBase64(derivePostQuantumKeys(OTHER_SEED).publicKey);
	const bad = verify(cert, { servicePublicKey: cert.servicePublicKey, pqPublicKey: other });
	assert.equal(check(bad, 'pqSignature').pass, false);
});

test('the signature is bound to this certificate class by its FIPS 204 context', () => {
	const cert = issue();
	const msg = canonicalCertBytes(cert);
	assert.equal(postQuantumVerify(cert.pqSignature, msg, cert.pqPublicKey), true);
	assert.equal(postQuantumVerify(cert.pqSignature, new Uint8Array([...msg, 0]), cert.pqPublicKey), false);
});

test('a legacy certificate without a co-signature still verifies', () => {
	const legacy = issue(SEED, { postQuantum: false });
	assert.equal('pqSignature' in legacy, false);
	const result = verify(legacy, { keyring: ringFor(SEED, { withPq: false }) });
	assert.equal(result.valid, true);
	assert.equal(check(result, 'pqSignature').pass, true);
	assert.match(check(result, 'pqSignature').detail, /no ML-DSA-65 co-signature/);
});

test('requirePostQuantum rejects a legacy certificate and one whose co-signature was stripped', () => {
	const stripped = (() => {
		const { pqSignature: _s, pqPublicKey: _k, pqSignatureScheme: _c, ...rest } = issue();
		return rest;
	})();
	const result = verify(stripped, { keyring: ringFor(SEED), requirePostQuantum: true });
	assert.equal(check(result, 'pqSignature').pass, false);
	assert.equal(result.valid, false);
	assert.equal(verify(issue(), { keyring: ringFor(SEED), requirePostQuantum: true }).valid, true);
});

test('requirePostQuantum with a pinned issuer that publishes no ML-DSA key cannot be satisfied by a self-asserted key', () => {
	const result = verify(issue(), { keyring: ringFor(SEED, { withPq: false }), requirePostQuantum: true });
	assert.equal(check(result, 'pqSignature').pass, false);
	assert.match(check(result, 'pqSignature').detail, /publishes no ML-DSA-65 key/);
});

test('the server keyring publishes the ML-DSA-65 key that verifies what the server signs', () => {
	const env = { ATTESTATION_SEED: Buffer.from(SEED).toString('hex') };
	const [entry] = publicKeyring(env);
	assert.equal(entry.pqAlgorithm, 'ml-dsa-65');
	assert.equal(entry.pqPublicKey, toBase64(derivePostQuantumKeys(SEED).publicKey));
	const cert = issue();
	const result = verify(cert, { keyring: [{ ...entry, keyId: 'sv-test' }] });
	assert.equal(result.valid, true, JSON.stringify(result.checks.filter((c) => !c.pass)));
});

const RECEIPT_CORE = {
	protocol: 'three-vanity/v1',
	receiptType: 'vanity-grind',
	address: 'AgNH1vfRutFqwyTVj8JxucoeMdhqDri3YLw1eezyGzk1',
	pattern: { prefix: 'AGN', suffix: null, ignoreCase: true },
	winningIndex: 41,
	attempts: 42,
	network: 'solana',
	ts: '2026-12-10T12:00:00.000Z',
};

test('a vanity receipt is co-signed with ML-DSA-65 and a tampered one fails', () => {
	const receipt = signReceipt({ core: RECEIPT_CORE, signingSeed: SEED });
	assert.equal(receipt.pqSignatureScheme, 'ml-dsa-65');
	assert.equal(verifyReceiptPostQuantumSignature(receipt), true);
	assert.equal(verifyReceiptPostQuantumSignature({ ...receipt, attempts: 1 }), false);
	const check = verifyVanityReceipt(receipt).checks.find((c) => c.id === 'pqSignature');
	assert.equal(check.pass, true);
	const tampered = verifyVanityReceipt({ ...receipt, attempts: 1 }).checks.find((c) => c.id === 'pqSignature');
	assert.equal(tampered.pass, false);
});

test('a receipt signed without the co-signature still verifies, and requirePostQuantum rejects it', () => {
	const legacy = signReceipt({ core: RECEIPT_CORE, signingSeed: SEED, postQuantum: false });
	assert.equal(verifyVanityReceipt(legacy).checks.find((c) => c.id === 'pqSignature').pass, true);
	const strict = verifyVanityReceipt(legacy, { requirePostQuantum: true });
	assert.equal(strict.checks.find((c) => c.id === 'pqSignature').pass, false);
});

test('a receipt co-signature and a certificate co-signature are not interchangeable', () => {
	const receipt = signReceipt({ core: RECEIPT_CORE, signingSeed: SEED });
	const cert = issue();
	// Present a certificate's message with a receipt-context signature, and the reverse.
	assert.equal(postQuantumVerify(receipt.pqSignature, canonicalReceiptBytes(receipt), receipt.pqPublicKey), false,
		'default (certificate) context must not accept a receipt signature');
	assert.equal(verifyCertificatePostQuantumSignature({ ...cert, pqSignature: receipt.pqSignature }), false);
});
