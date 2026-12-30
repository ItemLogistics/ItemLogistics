// A licence key as it is stored (#459): v1.<id of the key of the file>.<base64url of 12 random bytes, the encrypted text and its tag of 16 bytes>, with
// AES-256-GCM and a key of licence.key (db/licence-key-file.ts). This is the only place that encrypts and decrypts one. A stored text that is anything else
// counts as one that cannot be read, never as a plain key.
//
// Why something did not work is for the log, in words of this place alone: it says nothing of a licence key, of the file or of what the crypto said.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { all, type Db } from '../db/db.ts';
import { KeyFileError, keyFileToEncrypt, LICENCE_KEY_FILE, readKeyFile, type FileKey, type KeyFile } from '../db/licence-key-file.ts';
import type { Log } from '../signin/store.ts';

const CIPHER = 'aes-256-gcm', IV = 12, TAG = 16;
/** What the text is for, and its form: one made for anything else does not fit */
const PURPOSE = Buffer.from('ItemLogistics licence key v1');
const STORED = /^v1\.([0-9a-f]{8})\.([A-Za-z0-9_-]+)$/;

export function encrypted(text: string, { id, bytes }: FileKey): string {
    const iv = randomBytes(IV), cipher = createCipheriv(CIPHER, bytes, iv, { authTagLength: TAG });
    cipher.setAAD(PURPOSE);
    return `v1.${id}.${Buffer.concat([iv, cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url')}`;
}

function decrypted(sealed: Buffer, key: Buffer): string | null {
    try {
        const cipher = createDecipheriv(CIPHER, key, sealed.subarray(0, IV), { authTagLength: TAG });
        cipher.setAAD(PURPOSE);
        cipher.setAuthTag(sealed.subarray(-TAG));
        return Buffer.concat([cipher.update(sealed.subarray(IV, -TAG)), cipher.final()]).toString('utf8');
    } catch {
        return null;
    }
}

/** The licence key, or why it cannot be read. */
export type Opened = { readonly key: string } | { readonly why: string };

export function opened(stored: string, { keys }: KeyFile): Opened {
    const [, id, text] = STORED.exec(stored) ?? [], sealed = Buffer.from(text ?? '', 'base64url');
    if (id === undefined || sealed.length <= IV + TAG || sealed.toString('base64url') !== text) return { why: 'what is stored is no encrypted key' };
    const fitting = keys.filter((key) => key.id === id);
    if (fitting.length === 0) return { why: `${LICENCE_KEY_FILE} is another one: it has no line with the key ${id}` };
    for (const { bytes } of fitting) {
        const key = decrypted(sealed, bytes);
        if (key !== null) return { key };
    }
    return { why: 'what is stored is damaged' };
}

/** What the bookings and the route of a key need: both read the file each time. */
export interface LicenceKeys {
    /** As it is stored, another text each time. A KeyFileError, which the log has, when the file cannot be made or read: then nothing may be stored. */
    readonly encrypt: (key: string) => string;
    readonly open: (stored: string) => Opened;
}

/** dataDir: asked for each time, as a server without a database has none. */
export function licenceKeys(dataDir: () => string, log: Log): LicenceKeys {
    let isSaid = false;
    const looked = (file: KeyFile): KeyFile => {
        if (file.isOpen && !isSaid) log('warn', `other users of this computer can read or change ${LICENCE_KEY_FILE} in the data folder: give it the mode 0600`, {});
        isSaid ||= file.isOpen;
        return file;
    };
    return {
        encrypt(key) {
            try {
                return encrypted(key, looked(keyFileToEncrypt(dataDir())).keys[0]!);
            } catch (error) {
                if (error instanceof KeyFileError) log('warn', 'a licence key was not saved, as the file that encrypts it cannot be used', { reason: error.message });
                throw error;
            }
        },
        open(stored) {
            try {
                const file = readKeyFile(dataDir());
                return file === null ? { why: `${LICENCE_KEY_FILE} is missing` } : opened(stored, looked(file));
            } catch (error) {
                if (error instanceof KeyFileError) return { why: error.message };
                throw error;
            }
        },
    };
}

/**
 * How many licence keys are stored, with the module on or off, and how many of them name a key that the file does not have now. Those that are damaged
 * themselves are not found: nothing is decrypted for this. Without any the file is not looked at.
 */
export function storedKeys(db: Db, dataDir: string): { readonly count: number; readonly unreadable: number } {
    // The beginning of each up to the second dot, which is no secret
    const found = all(db, `SELECT substr("LicenceKey", 1, 12) AS "Start", count(*) AS "Count" FROM "SoftwareEntries" WHERE "LicenceKey" IS NOT NULL GROUP BY substr("LicenceKey", 1, 12) -- any order`)
        .map((r) => ({ start: String(r['Start']), count: Number(r['Count']) })), sum = (of: typeof found): number => of.reduce((n, { count }) => n + count, 0);
    if (found.length === 0) return { count: 0, unreadable: 0 };
    let starts: string[] = [];
    try {
        starts = (readKeyFile(dataDir)?.keys ?? []).map(({ id }) => `v1.${id}.`);
    } catch (error) {
        if (!(error instanceof KeyFileError)) throw error;
    }
    return { count: sum(found), unreadable: sum(found.filter(({ start }) => !starts.includes(start))) };
}
