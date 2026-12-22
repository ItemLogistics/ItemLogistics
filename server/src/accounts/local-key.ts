// The key of /api/local (#65 step 12), as LocalApiSecret.cs checks it: a request comes from a program on this computer
// when it knows the content of local-api.key in the data folder. The key decides; the loopback address is a second
// condition and proves nothing alone.
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { join } from 'node:path';
import { ipv6Bytes } from '../signin/address.ts';

export const LOCAL_KEY_HEADER = 'X-Local-Secret';
export const LOCAL_KEY_FILE = 'local-api.key';

/** The key in the data folder, or null: no file, not readable, or not exactly 64 hex characters (LocalApiSecret.Read). */
export function readLocalKey(dataDir: string): string | null {
    try {
        const text = readFileSync(join(dataDir, LOCAL_KEY_FILE), 'utf8').trim();
        return /^[0-9A-Fa-f]{64}$/.test(text) ? text : null;
    } catch {
        return null;
    }
}

/** IPAddress.IsLoopback: 127.0.0.0/8, ::1 and ::ffff:127.0.0.1; an address with a zone is none. */
function isLoopback(address: string): boolean {
    if (isIPv4(address)) return address.startsWith('127.');
    const bytes = address.includes('%') ? null : ipv6Bytes(address);
    if (bytes === null) return false;
    const hex = Buffer.from(bytes).toString('hex');
    return hex === '1'.padStart(32, '0') || hex === 'ffff7f000001'.padStart(32, '0');
}

const hash = (text: string): Buffer => createHash('sha256').update(text, 'utf8').digest();

/**
 * Whether a request to /api/local may go on: the client's address is loopback and the header is the key in dataDir, which
 * is read for each request. Without a header or without a valid key nothing is compared and nothing fits.
 */
export function localKeyFits(address: string | null | undefined, header: string | null | undefined, dataDir: string): boolean {
    if (!address || !isLoopback(address) || !header) return false;
    const key = readLocalKey(dataDir);
    return key !== null && timingSafeEqual(hash(header), hash(key));
}
