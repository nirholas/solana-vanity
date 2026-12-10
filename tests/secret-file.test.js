/**
 * Secret key files written by the CLI must be readable by the owner only.
 * writeFileSync with no mode creates a 0644 file under the usual 022 umask,
 * which leaves a wallet key readable by every local user, and it leaves a
 * pre-existing looser file as loose as it was.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { handle } from '../server/app.mjs';
import { writeSecretFile } from '../src/secret-file.js';

const CLI = fileURLToPath(new URL('../cli/solana-vanity.js', import.meta.url));
const mode = (path) => statSync(path).mode & 0o777;

function withTmp(fn) {
	const dir = mkdtempSync(join(tmpdir(), 'sv-secret-'));
	try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

function runCli(args) {
	return spawnSync(process.execPath, [CLI, ...args], {
		encoding: 'utf8',
		timeout: 60_000,
		env: { ...process.env, NO_COLOR: '1' },
	});
}

test('grind --out creates the keypair file owner-only', { skip: process.platform === 'win32' }, () => withTmp((dir) => {
	const out = join(dir, 'wallet.json');
	const r = runCli(['grind', '--prefix', 'a', '--ignore-case', '--cores', '1', '--out', out]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(mode(out), 0o600);
	assert.equal(JSON.parse(readFileSync(out, 'utf8')).length, 64);
}));

test('grind --out tightens a keypair file that already exists with loose permissions', { skip: process.platform === 'win32' }, () => withTmp((dir) => {
	const out = join(dir, 'wallet.json');
	writeFileSync(out, 'old');
	chmodSync(out, 0o644);
	const r = runCli(['grind', '--prefix', 'a', '--ignore-case', '--cores', '1', '--out', out]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(mode(out), 0o600);
	assert.equal(JSON.parse(readFileSync(out, 'utf8')).length, 64);
}));

test('grind --mnemonic --out writes the keypair owner-only', { skip: process.platform === 'win32' }, () => withTmp((dir) => {
	const out = join(dir, 'mnemonic-wallet.json');
	const r = runCli(['grind', '--mnemonic', '--prefix', 'a', '--ignore-case', '--out', out]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(mode(out), 0o600);
}));

test('writeSecretFile creates owner-only, tightens an existing file and replaces its content', { skip: process.platform === 'win32' }, () => withTmp((dir) => {
	const path = join(dir, 'k.json');
	writeSecretFile(path, 'first-and-longer');
	assert.equal(mode(path), 0o600);
	chmodSync(path, 0o666);
	writeSecretFile(path, 'second');
	assert.equal(mode(path), 0o600);
	assert.equal(readFileSync(path, 'utf8'), 'second');
}));

test('delegate --out writes the combined split-key secret owner-only', { skip: process.platform === 'win32' }, async () => {
	const server = createServer(async (req, res) => {
		const chunks = [];
		for await (const chunk of req) chunks.push(chunk);
		const request = new Request(`http://${req.headers.host}${req.url}`, {
			method: req.method,
			headers: { 'content-type': 'application/json' },
			body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
		});
		const response = await handle(request, {});
		res.writeHead(response.status, { 'content-type': 'application/json' });
		res.end(await response.text());
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const dir = mkdtempSync(join(tmpdir(), 'sv-secret-'));
	try {
		const out = join(dir, 'split.json');
		const api = `http://127.0.0.1:${server.address().port}`;
		const child = spawn(process.execPath, [CLI, 'delegate', '--prefix', 'a', '--ignore-case', '--api', api, '--out', out], {
			env: { ...process.env, NO_COLOR: '1' },
			stdio: ['ignore', 'ignore', 'pipe'],
		});
		let stderr = '';
		child.stderr.on('data', (d) => { stderr += d; });
		const code = await new Promise((resolve) => child.on('close', resolve));
		assert.equal(code, 0, stderr);
		assert.equal(mode(out), 0o600);
		assert.equal(JSON.parse(readFileSync(out, 'utf8')).scheme, 'ed25519-split-key/v1');
	} finally {
		server.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
