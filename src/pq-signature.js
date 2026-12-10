/**
 * Post-quantum co-signature for proof-of-grind certificates: ML-DSA-65
 * (FIPS 204, security category 3).
 *
 * The Ed25519 attestation signature stays exactly as it was, so every existing
 * verifier keeps working. A certificate additionally carries an ML-DSA-65
 * signature over the same canonical bytes. A verifier that understands it
 * checks both, and a certificate forged by someone who can break Ed25519 (a
 * future quantum computer) still fails the second signature.
 *
 * No new operator secret: the ML-DSA key pair is derived deterministically from
 * the existing 32-byte Ed25519 attestation seed through HKDF-SHA-256 with a
 * domain-separated `info` string, so `ATTESTATION_SEED` continues to be the one
 * secret an operator manages, and the Ed25519 key and the ML-DSA key can never
 * be derived from one another (HKDF output does not reveal its input).
 *
 * The signature carries a FIPS 204 context string per message class (certificate
 * or receipt), so a signature made for one is not valid for the other.
 *
 * Pure and isomorphic, like the rest of the verifier (Node, Workers, browser).
 */

import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha256';

export const PQ_SIGNATURE_SCHEME = 'ml-dsa-65';

const enc = new TextEncoder();
const HKDF_INFO = enc.encode('three-pog/ml-dsa-65/key/v1');

/**
 * FIPS 204 context strings, one per signed message class. A signature made for
 * one class does not verify as another, even under the same ML-DSA key.
 */
export const PQ_CONTEXT_CERTIFICATE = enc.encode('three-pog/cert/ml-dsa-65/v1');
export const PQ_CONTEXT_RECEIPT = enc.encode('three-vanity/receipt/ml-dsa-65/v1');

/** FIPS 204 ML-DSA-65 sizes in bytes. */
export const ML_DSA_65_PUBLIC_KEY_BYTES = 1952;
export const ML_DSA_65_SIGNATURE_BYTES = 3309;

/** @type {{ seedKey: string, keys: { publicKey: Uint8Array, secretKey: Uint8Array } } | null} */
let lastKeys = null;

export function toBase64(bytes) {
	let s = '';
	for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(s);
}

export function fromBase64(text) {
	if (typeof text !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.length % 4 !== 0) {
		throw new Error('not canonical base64');
	}
	const bin = atob(text);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

/**
 * Derive the ML-DSA-65 key pair that belongs to an Ed25519 attestation seed.
 * @param {Uint8Array} attestationSeed 32 bytes
 * @returns {{ publicKey: Uint8Array, secretKey: Uint8Array }}
 */
export function derivePostQuantumKeys(attestationSeed) {
	if (!(attestationSeed instanceof Uint8Array) || attestationSeed.length !== 32) {
		throw new Error('attestation seed must be 32 bytes');
	}
	const seedKey = toBase64(attestationSeed);
	if (lastKeys && lastKeys.seedKey === seedKey) return lastKeys.keys;
	const mlSeed = hkdf(sha256, attestationSeed, undefined, HKDF_INFO, 32);
	const keys = ml_dsa65.keygen(mlSeed);
	lastKeys = { seedKey, keys };
	return keys;
}

/**
 * ML-DSA-65 signature over `message` with the key derived from the seed.
 * @param {Uint8Array} message
 * @param {Uint8Array} attestationSeed
 * @param {Uint8Array} [context] FIPS 204 context, default the certificate class.
 * @returns {{ signature: string, publicKey: string }} both base64
 */
export function postQuantumSign(message, attestationSeed, context = PQ_CONTEXT_CERTIFICATE) {
	const { publicKey, secretKey } = derivePostQuantumKeys(attestationSeed);
	const signature = ml_dsa65.sign(message, secretKey, { context });
	return { signature: toBase64(signature), publicKey: toBase64(publicKey) };
}

/**
 * Verify an ML-DSA-65 signature. Never throws: malformed input is `false`.
 * @param {string} signatureB64
 * @param {Uint8Array} message
 * @param {string} publicKeyB64
 * @param {Uint8Array} [context] FIPS 204 context, default the certificate class.
 * @returns {boolean}
 */
export function postQuantumVerify(signatureB64, message, publicKeyB64, context = PQ_CONTEXT_CERTIFICATE) {
	try {
		const signature = fromBase64(signatureB64);
		const publicKey = fromBase64(publicKeyB64);
		if (signature.length !== ML_DSA_65_SIGNATURE_BYTES || publicKey.length !== ML_DSA_65_PUBLIC_KEY_BYTES) return false;
		return ml_dsa65.verify(signature, message, publicKey, { context });
	} catch {
		return false;
	}
}
