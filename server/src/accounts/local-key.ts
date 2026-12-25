// The key of /api/local (#65 step 12): a request comes from a program on this computer
// when it knows the content of local-api.key in the data folder. The key decides; the loopback address is a second
// condition and proves nothing alone.
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isLoopback } from '../lib/loopback.ts';

export const LOCAL_KEY_HEADER = 'X-Local-Secret';
export const LOCAL_KEY_FILE = 'local-api.key';

/** The key in the data folder, or null: no file, not readable, or not exactly 64 hex characters. */
export function readLocalKey(dataDir: string): string | null {
    try {
        const text = readFileSync(join(dataDir, LOCAL_KEY_FILE), 'utf8').trim();
        return /^[0-9A-Fa-f]{64}$/.test(text) ? text : null;
    } catch {
        return null;
    }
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
