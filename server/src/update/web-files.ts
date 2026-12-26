// The two files the app and the updater exchange for a request from the browser (docs/offline-updates.md, section 4.3).
// The app writes `request` into the inbox, last of all and always under this one name:
//
//   { "format": 1, "kind": "update", "id": "<32 hex digits>" }, and beside it <id>.sig.json and <id>.tar.gz, or
//   { "format": 1, "kind": "cert", "id": "<32 hex digits>", "dns": ["<name>"], "ips": ["<address>"] } alone.
//
// The updater writes web.json, the answer to the last request (root 0644,
// always whole). Both ends may be of another version than the other one, so format 1 of either file is read for good:
// a field of the answer that is missing counts as null, one that nobody knows is ignored, and new fields may come.
import { readSmall, writeAtomic } from './files.ts';
import { isVersion } from './rules.ts';

export const MAX_REQUEST = 4096;
/** So many names and addresses in all may be asked for in one certificate. */
export const MAX_ASKED = 20;
export const MAX_MESSAGE = 1500;
/** The largest status.json (status.ts) either end reads: with 200 long approved names it is over 64 KB. */
export const MAX_STATUS = 256 * 1024;

/** What an id is made of; no other text of a request ever becomes part of a path. */
export const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);

/**
 * Why a request was refused, or an update did not succeed. The app has a text for each.
 *   signature      checks 1 to 3: the .sig.json, its signature, product and platform
 *   older          check 4: not newer than the installed version, or too new for it
 *   package        checks 5 and 6: another size, other bytes, or not a whole release
 *   failed-before  this version did not succeed here before
 *   space          too little free space (with needMb and freeMb)
 *   database       the copy of the database is damaged
 *   busy           another updater, the certificate tool or install.sh runs
 *   open           an earlier run did not end
 *   wait           the pause after the last run (until next)
 *   off            requests from the browser are switched off
 *   stopped        the app does not run, or is being stopped
 *   process        a process of the service user was left after the stop
 *   request        a file of the request is missing, or not a plain file of the app
 *   unknown        a format or a kind this updater does not know
 *   inbox          the request could not be removed
 *   start          the new version had been started and did not get healthy
 *   kept           the same, and the data was not put back, as it is in PostgreSQL
 *   other          everything else
 */
export const CODES = [
    'signature', 'older', 'package', 'failed-before', 'space', 'database', 'busy', 'open', 'wait', 'off', 'stopped',
    'process', 'request', 'unknown', 'inbox', 'start', 'kept', 'other',
] as const;

/**
 * The same for a request for a certificate (cert-request.ts), where start means that the app did not serve the new one.
 *   no-ca     there is no CA of this server, or the served certificate is not from one
 *   settings  HTTPS is off, uses Let's Encrypt, or a proxy in front of the app handles it
 *   address   the server does not have one of the addresses
 *   name      a name that nobody approved at the terminal, or one outside the CA's limits
 *   same      the served certificate has just these names, and no renewal is due or failed
 *   ca-end    the CA has 30 days or less left
 */
export const CERT_CODES = [
    'no-ca', 'settings', 'address', 'name', 'same', 'ca-end', 'busy', 'open', 'wait', 'off', 'stopped', 'process', 'request',
    'unknown', 'inbox', 'start', 'other',
] as const;
export type Code = typeof CODES[number] | typeof CERT_CODES[number];
const ALL_CODES: ReadonlySet<unknown> = new Set([...CODES, ...CERT_CODES]);

export const RESULTS = ['updated', 'rolled-back', 'refused', 'failed', 'interrupted'] as const;
export const CERT_RESULTS = ['changed', 'rolled-back', 'refused', 'failed', 'interrupted'] as const;
export type WebResult = typeof RESULTS[number] | typeof CERT_RESULTS[number];
const ALL_RESULTS: ReadonlySet<unknown> = new Set([...RESULTS, ...CERT_RESULTS]);
export const isWebResult = (value: unknown): value is WebResult => ALL_RESULTS.has(value);
/** What was asked for was done. */
export const isSuccess = (result: WebResult): boolean => result === 'updated' || result === 'changed';

/** The names and addresses asked for, as they came: no name of them has been looked at. */
export interface Asked {
    readonly dns: readonly string[];
    readonly ips: readonly string[];
}

export interface Request {
    readonly id: string;
    /** Null when it is no plain word. */
    readonly kind: string | null;
    /** False: a format or a kind that is not among those asked for; nothing else of it was looked at. */
    readonly known: boolean;
    /** Only with the kind cert: null when the request is not of its form. */
    readonly asked?: Asked | null;
}

/** The text of a request for an update; with asked, of one for a certificate. */
export const requestText = (id: string, asked?: Asked): string =>
    `${JSON.stringify(asked === undefined ? { format: 1, kind: 'update', id } : { format: 1, kind: 'cert', id, dns: asked.dns, ips: asked.ips })}\n`;

const object = (text: string): Record<string, unknown> | null => {
    try {
        const value: unknown = JSON.parse(text);
        return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
    } catch {
        return null;
    }
};

const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string');

/** What a request for a certificate asks for: exactly its five fields, two lists of text, 1 to MAX_ASKED entries in all. */
function askedIn(o: Record<string, unknown>): Asked | null {
    const { dns, ips } = o;
    if (Object.keys(o).length !== 5 || !isTexts(dns) || !isTexts(ips)) return null;
    const count = dns.length + ips.length;
    return count >= 1 && count <= MAX_ASKED ? { dns, ips } : null;
}

/** A request, or null when it is not valid: without a valid id there is nobody to answer. */
export function parseRequest(text: string, kinds: readonly string[]): Request | null {
    const o = object(text);
    if (!o || !isId(o.id)) return null;
    const kind = typeof o.kind === 'string' && /^[a-z]{1,20}$/.test(o.kind) ? o.kind : null;
    if (typeof o.format !== 'number' || typeof o.kind !== 'string') return null;
    if (o.format !== 1 || kind === null || !kinds.includes(kind)) return { id: o.id, kind, known: false };
    if (kind === 'cert') return { id: o.id, kind, known: true, asked: askedIn(o) };
    return Object.keys(o).length === 3 ? { id: o.id, kind, known: true } : null;
}

export interface Answer {
    readonly format: 1;
    readonly id: string;
    readonly kind: string | null;
    readonly state: 'running' | 'done';
    /** Written before the app is stopped for this request: whoever ends the answer knows that the app has to come back. */
    readonly stopped: boolean;
    readonly result: WebResult | null;
    /** Only with refused, rolled-back and failed; from and to only with an update. */
    readonly code: Code | null;
    readonly from: string | null;
    readonly to: string | null;
    readonly needMb: number | null;
    readonly freeMb: number | null;
    /** From when the next request is taken. */
    readonly next: string | null;
    /** The updater's own sentence, English, on one line. */
    readonly message: string | null;
    readonly started: string | null;
    readonly finished: string | null;
}

/** A running answer without anything known yet. */
export const newAnswer = (id: string, kind: string | null, started: Date): Answer => ({
    format: 1, id, kind, state: 'running', stopped: false, result: null, code: null, from: null, to: null,
    needMb: null, freeMb: null, next: null, message: null, started: started.toISOString(), finished: null,
});

const version = (value: unknown): string | null => (isVersion(value) ? value : null);
const count = (value: unknown): number | null => (Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null);
const time = (value: unknown): string | null =>
    typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null;

/** An answer field by field, or null when it is none of format 1 with an id and a state. */
export function parseAnswer(text: string): Answer | null {
    const o = object(text);
    if (!o || o.format !== 1 || !isId(o.id) || (o.state !== 'running' && o.state !== 'done')) return null;
    const code = ALL_CODES.has(o.code) ? o.code as Code : typeof o.code === 'string' ? 'other' : null;
    return {
        format: 1, id: o.id, kind: typeof o.kind === 'string' ? o.kind.slice(0, 20) : null, state: o.state, stopped: o.stopped === true,
        result: isWebResult(o.result) ? o.result : null, code, from: version(o.from), to: version(o.to),
        needMb: count(o.needMb), freeMb: count(o.freeMb), next: time(o.next),
        message: typeof o.message === 'string' ? o.message.slice(0, MAX_MESSAGE) : null, started: time(o.started), finished: time(o.finished),
    };
}

/** web.json: null when there is none; an error when it cannot be read, 'unreadable' when it is no answer. */
export async function readAnswer(path: string): Promise<Answer | 'unreadable' | null> {
    const text = await readSmall(path);
    return text === null ? null : parseAnswer(text) ?? 'unreadable';
}

/** The answer when it is still running, else null. */
export async function runningAnswer(path: string): Promise<Answer | null> {
    const answer = await readAnswer(path);
    return answer !== null && answer !== 'unreadable' && answer.state === 'running' ? answer : null;
}

export async function writeAnswer(path: string, answer: Answer): Promise<void> {
    await writeAtomic(path, `${JSON.stringify(answer)}\n`, 0o644);
}

/** Ends the pause that a finished answer names: the app knows the pause only from there. A running answer is left to its run. */
export async function clearNext(path: string): Promise<void> {
    const answer = await readAnswer(path);
    if (answer !== null && answer !== 'unreadable' && answer.state === 'done' && answer.next !== null) await writeAnswer(path, { ...answer, next: null });
}
