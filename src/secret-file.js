/**
 * Write secret key material to disk owner-only.
 *
 * `writeFileSync(path, data)` creates the file with mode 0666 minus the umask,
 * which is 0644 on a default setup: a wallet key anyone on the machine can
 * read. This helper creates the file with mode 0600 and, because the mode
 * argument of open(2) only applies to files that do not exist yet, also
 * fchmods the open descriptor so a pre-existing looser file is tightened
 * before any key byte is written into it.
 *
 * Node only: the browser build never writes files.
 */

import { closeSync, fchmodSync, openSync, writeSync, constants } from 'node:fs';

const FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC;

/**
 * @param {string} path
 * @param {string | Uint8Array} data
 */
export function writeSecretFile(path, data) {
	const fd = openSync(path, FLAGS, 0o600);
	try {
		fchmodSync(fd, 0o600);
		const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
		let written = 0;
		while (written < bytes.length) written += writeSync(fd, bytes, written);
	} finally {
		closeSync(fd);
	}
}
