// The update that is on its way in the browser (#103, docs/offline-updates.md, section 4.3): one at a time, known only in this
// process, with its files in the inbox of the updater. A request for a certificate with other names stands in its place: it has
// no files, so it begins as requested. Its phases:
//
//   accepted   the signature file was right and is in the inbox
//   uploading  the package is on its way: nobody can replace or discard it
//   checked    the package is there, whole and the one the signature names
//   requested  the request is written, or about to be: root takes it, and its answer in web.json ends this phase
//   withdrawn  root did not answer in time, so the request was taken back
//
// State and files go together: whatever ends an upload deletes its files too. An upload that nobody goes on with ends after an
// hour. While one is requested, no backup is restored (hosting/busy.ts).
//
// The folder belongs to the app, so the app deletes in it whatever it does not know, at every start and every ten minutes, also
// the folders root has put aside (update/inbox.ts). Everything beside the folder is root's: the app only reads it.
import {
    closeSync, constants, fsyncSync, lstatSync, openSync, readdirSync, renameSync, unlinkSync, writeFileSync, type Stats,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { take } from '../../hosting/busy.ts';
import type { UpdaterState } from '../../hosting/updater.ts';
import { errorText } from '../../log.ts';
import type { Log } from '../../signin/store.ts';
import { errno, readSmall } from '../../update/files.ts';
import { REQUEST } from '../../update/inbox.ts';
import { layout, type Layout } from '../../update/paths.ts';
import { isVersion, type Manifest } from '../../update/rules.ts';
import { MAX_REQUEST, MAX_STATUS, parseRequest, readAnswer, requestText, type Answer, type Asked } from '../../update/web-files.ts';

const SECOND = 1_000, MINUTE = 60 * SECOND;
/** So long an upload waits for its next step. */
export const IDLE_MS = 60 * MINUTE;
/** After so long without an answer of root a request is taken back, so that no update begins hours later with nobody there. */
export const TAKE_BACK_MS = 10 * MINUTE;
/** From then on a page says that the server has not begun. */
export const WAITING_MS = 30 * SECOND;
/** The unit of the updater ends a run after two hours; an answer that says "running" for longer is of no run any more. */
const LONGEST_RUN_MS = 130 * MINUTE;
const SWEEP_MS = 10 * MINUTE;
/** How often the answer of root is looked for. */
const WATCH_MS = 5 * SECOND;

export type Phase = 'accepted' | 'uploading' | 'checked' | 'requested' | 'withdrawn';

export interface Upload {
    readonly id: string;
    readonly kind: string | null;
    /** Null for a certificate, and for a request that was there before this process: only its id and its kind are known. */
    readonly manifest: Manifest | null;
    /** The account that sent the signature file */
    readonly by: string | null;
    /** The last activity, in ms since 1970 */
    readonly at: number;
    readonly phase: Phase;
}

export type Last = Answer | 'unreadable' | null;

const answers = (last: Last, id: string): last is Answer => last !== null && last !== 'unreadable' && last.id === id;
/** Whether an updater is at work for a request, this one or an earlier one. */
export const atWork = (last: Last, now: number): boolean => last !== null && last !== 'unreadable' && last.state === 'running'
    && last.started !== null && now - Date.parse(last.started) < LONGEST_RUN_MS;
/** Whether the page has to say that the server has not begun. */
export const isWaiting = (upload: Upload | null, last: Last, now: number): boolean =>
    upload?.phase === 'requested' && !answers(last, upload.id) && now - upload.at >= WAITING_MS;

/** Whether this upload is over: it was left lying, root has answered it, or the run for it ended without being able to say so. */
function isOver({ id, phase, at }: Upload, last: Last, now: number): boolean {
    switch (phase) {
        case 'accepted': case 'checked': return now - at >= IDLE_MS;
        case 'uploading': return false;
        case 'requested': return answers(last, id) && (last.state === 'done' || now - at >= TAKE_BACK_MS + LONGEST_RUN_MS);
        // Root had taken it at the last moment
        case 'withdrawn': return answers(last, id);
    }
}

/** The last run in status.json, also one at the terminal. Without a command the file holds only the certificates. */
export interface LastRun {
    readonly command: string;
    readonly result: string | null;
    readonly from: string | null;
    readonly to: string | null;
    readonly finished: string | null;
    /** Only when the data stayed as it was, as it is in PostgreSQL: the reason the answer in web.json has for it */
    readonly code?: 'kept';
}

const word = (value: unknown): string | null => (typeof value === 'string' && /^[a-z-]{1,20}$/.test(value) ? value : null);

function parseRun(text: string | null): LastRun | null {
    const o = JSON.parse(text ?? 'null') as Record<string, unknown> | null;
    const command = word(o?.['command']), { result, from, to, finished } = o ?? {};
    return command === null ? null : {
        command, result: word(result), from: isVersion(from) ? from : null, to: isVersion(to) ? to : null,
        finished: typeof finished === 'string' && !Number.isNaN(Date.parse(finished)) ? new Date(finished).toISOString() : null,
        ...(o?.['databaseStays'] === true ? { code: 'kept' } : {}),
    };
}

/** The id in the name of a file of an upload: <id>.sig.json, <id>.tar.gz, .<id>.part and .<id>.new. */
const idIn = (name: string): string | null => /^\.?([0-9a-f]{32})\.(?:sig\.json|tar\.gz|part|new)$/.exec(name)?.[1] ?? null;
/** A folder root found in the place of a request (update/inbox.ts removeFrom). */
const ASIDE = /^\.gone-/;

function syncFolder(path: string): void {
    const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
}

export interface UploadsOptions {
    /** The folder every path of the updater is below (hosting/updater.ts updaterRoot) */
    readonly root: string;
    readonly here: () => UpdaterState;
    readonly log: Log;
    readonly now?: () => number;
}

export class Uploads {
    readonly l: Layout;
    readonly #here: () => UpdaterState;
    readonly #log: Log;
    readonly #now: () => number;
    #upload: Upload | null = null;
    /** Gives back the lock of hosting/busy.ts, which is held while the upload is requested */
    #release: (() => void) | null = null;
    /** What was there before the claim: it is there again when the request cannot be made */
    #before: Upload | null = null;
    #watch: NodeJS.Timeout | undefined;
    /** The upload whose request was already gone when it was to be taken back */
    #missing: string | null = null;

    constructor({ root, here, log, now = Date.now }: UploadsOptions) {
        this.l = layout(root);
        this.#here = here;
        this.#log = log;
        this.#now = now;
    }

    get current(): Upload | null {
        return this.#upload;
    }

    /** Whether there is an updater at all, whose files tell something. */
    get #managed(): boolean {
        return !['dev', 'none'].includes(this.#here());
    }

    /** What root said last. It never throws. */
    async last(): Promise<Last> {
        return this.#managed ? readAnswer(this.l.webFile).catch(() => 'unreadable' as const) : null;
    }

    /** The last run of the updater, from the browser or not; null when there is none or its file cannot be read. */
    async lastRun(): Promise<LastRun | null> {
        return this.#managed ? readSmall(this.l.statusFile, MAX_STATUS).then(parseRun).catch(() => null) : null;
    }

    /** What the pages show of the upload. It changes nothing. */
    shown(last: Last): Upload | null {
        const upload = this.#upload;
        return upload === null || isOver(upload, last, this.#now()) ? null : upload;
    }

    path(name: string): string {
        return join(this.l.inbox, name);
    }
    signature = ({ id }: Pick<Upload, 'id'>): string => this.path(`${id}.sig.json`);
    package = ({ id }: Pick<Upload, 'id'>): string => this.path(`${id}.tar.gz`);
    part = ({ id }: Pick<Upload, 'id'>): string => this.path(`.${id}.part`);
    #newRequest = ({ id }: Pick<Upload, 'id'>): string => this.path(`.${id}.new`);

    /** Deletes a file of the inbox, never what is in a folder or behind a link. It never throws. */
    unlink(path: string): 'deleted' | 'missing' | 'stays' {
        try {
            unlinkSync(path);
            return 'deleted';
        } catch (error) {
            if (errno(error) === 'ENOENT') return 'missing';
            this.#log('warn', 'a file of an update could not be deleted', { event: 'update-left', file: path, error: errorText(error) });
            return 'stays';
        }
    }

    #unlinkFiles(upload: Upload): void {
        for (const file of [this.signature(upload), this.package(upload), this.part(upload), this.#newRequest(upload)]) this.unlink(file);
    }

    /** The bytes the files of the upload take, which a new one gets. */
    get bytes(): number {
        const upload = this.#upload;
        return upload === null ? 0 : [this.signature(upload), this.package(upload)]
            .reduce((sum, file) => sum + (lstatSync(file, { throwIfNoEntry: false })?.size ?? 0), 0);
    }

    /** Ends the upload with its files; as withdrawn it stays known, so that a page can say so. */
    #end(upload: Upload, withdrawn = false): void {
        this.#unlinkFiles(upload);
        this.#upload = withdrawn ? { ...upload, phase: 'withdrawn', at: this.#now() } : null;
        this.#free();
    }

    #free(): void {
        clearInterval(this.#watch);
        this.#release?.();
        this.#release = null;
        this.#before = null;
        this.#missing = null;
    }

    /** A new upload with its signature file, in the place of the one before. An error of the disk is thrown, and there is none then. */
    accept(manifest: Manifest, bytes: Uint8Array, by: string | null): Upload {
        if (this.#upload !== null) this.#end(this.#upload);
        const upload: Upload = { id: randomBytes(16).toString('hex'), kind: 'update', manifest, by, at: this.#now(), phase: 'accepted' };
        this.#write(this.signature(upload), bytes);
        return this.#upload = upload;
    }

    /** Writes a new file and syncs it; one that is not whole does not stay. */
    #write(path: string, content: string | Uint8Array): void {
        const fd = openSync(path, 'wx', 0o600);
        try {
            writeFileSync(fd, content);
            fsyncSync(fd);
        } catch (error) {
            this.unlink(path);
            throw error;
        } finally {
            closeSync(fd);
        }
    }

    /** The next phase of the upload, which begins now. */
    move(phase: 'accepted' | 'uploading' | 'checked'): void {
        if (this.#upload !== null) this.#upload = { ...this.#upload, phase, at: this.#now() };
    }

    discard(): void {
        if (this.#upload !== null) this.#end(this.#upload);
    }

    /** Whether both files of a checked upload are still there as they were written. */
    isWhole(upload: Upload): boolean {
        const size = (file: string): number | null => {
            const stat = lstatSync(file, { throwIfNoEntry: false });
            return stat?.isFile() === true ? stat.size : null;
        };
        return (size(this.signature(upload)) ?? 0) > 0 && size(this.package(upload)) === upload.manifest?.file.size;
    }

    /** From here on nobody else replaces, discards or asks for it. release: gives back the lock, which the caller has taken. */
    claim(upload: Upload, release: () => void): Upload {
        this.#release = release;
        this.#before = this.#upload;
        return this.#upload = { ...upload, phase: 'requested', at: this.#now() };
    }

    /** The same for a certificate, in the place of the upload that is there. */
    claimCertificate(by: string | null, release: () => void): Upload {
        return this.claim({ id: randomBytes(16).toString('hex'), kind: 'cert', manifest: null, by, at: this.#now(), phase: 'requested' }, release);
    }

    /** The request could not be made: the upload is as before, and may be asked for again. */
    unclaim(): void {
        this.#upload = this.#before && { ...this.#before, at: this.#now() };
        this.#free();
    }

    /**
     * Writes the request, last of all: from the rename on root may take it. An error is thrown only when there is no request.
     * asked: the names, for a certificate.
     */
    request(upload: Upload, asked?: Asked): void {
        const file = this.#newRequest(upload), before = this.#before;
        this.#write(file, requestText(upload.id, asked));
        try {
            // The names of the two files first: a power cut must not leave a request without them
            syncFolder(this.l.inbox);
            renameSync(file, this.path(REQUEST));
        } catch (error) {
            this.unlink(file);
            throw error;
        }
        try {
            syncFolder(this.l.inbox);
        } catch (error) {
            this.#log('warn', 'the request of an update may be lost in a power cut', { event: 'update-request-sync', error: errorText(error) });
        }
        // An upload whose place a certificate took
        if (before !== null && before.id !== upload.id) this.#unlinkFiles(before);
        this.#follow();
    }

    #follow(): void {
        clearInterval(this.#watch);
        this.#watch = setInterval(() => void this.settle(), WATCH_MS).unref();
    }

    /** Ends what is over: an upload left lying, a request root has answered, or one it did not answer in time. It never throws. */
    async settle(): Promise<void> {
        const upload = this.#upload;
        if (upload === null) return;
        const last = await this.last();
        // Meanwhile a request went on with it
        if (this.#upload !== upload) return;
        const now = this.#now();
        // The clock was set back: the time counts from here
        if (upload.at > now) this.#upload = { ...upload, at: now };
        else if (isOver(upload, last, now)) this.#end(upload);
        else if (upload.phase === 'requested' && !answers(last, upload.id) && now - upload.at >= TAKE_BACK_MS) this.#takeBack(upload);
    }

    /** The request first: without it no update begins. While it cannot be deleted, the upload stays requested. */
    #takeBack(upload: Upload): void {
        const request = this.unlink(this.path(REQUEST));
        if (request === 'stays') return;
        // Root has taken it, perhaps just now: its answer has until the next look
        if (request === 'missing' && this.#missing !== upload.id) {
            this.#missing = upload.id;
            return;
        }
        this.#log('warn', 'the updater did not answer, so the request was taken back', { event: 'update-withdrawn', kind: upload.kind, id: upload.id });
        this.#end(upload, true);
    }

    /**
     * At the start of the server: a request that still lies there is taken over, everything else in the inbox belongs to a server
     * that is gone. Then every ten minutes what is left over goes. It never throws.
     */
    async begin(): Promise<void> {
        if (this.#managed) {
            await this.#adopt().catch((error: unknown) => this.#log('warn', 'the inbox of the updater could not be read', { event: 'update-inbox', error: errorText(error) }));
            this.sweep(true);
        }
        setInterval(() => void this.settle().then(() => this.sweep()), SWEEP_MS).unref();
    }

    async #adopt(): Promise<void> {
        const text = await readSmall(this.path(REQUEST), MAX_REQUEST);
        const request = text === null ? null : parseRequest(text, ['update', 'cert']);
        const written = lstatSync(this.path(REQUEST), { throwIfNoEntry: false })?.mtimeMs;
        if (request === null || written === undefined) return;
        this.#upload = { id: request.id, kind: request.kind, manifest: null, by: null, at: Math.min(written, this.#now()), phase: 'requested' };
        this.#release = take('update');
        this.#follow();
        await this.settle();
    }

    /** Deletes the files no upload has: all of them at the start, later those that are older than an hour. It never throws. */
    sweep(start = false): void {
        if (!this.#managed) return;
        let names: string[] = [];
        try {
            names = readdirSync(this.l.inbox);
        } catch (error) {
            if (errno(error) !== 'ENOENT') this.#log('warn', 'the inbox of the updater could not be read', { event: 'update-inbox', error: errorText(error) });
        }
        for (const name of names) {
            const path = this.path(name);
            if (ASIDE.test(name)) {
                rm(path, { recursive: true, force: true }).catch((error: unknown) =>
                    this.#log('warn', 'a file of an update could not be deleted', { event: 'update-left', file: path, error: errorText(error) }));
                continue;
            }
            const stat = this.#statOf(path);
            if (stat === null || stat.isDirectory()) continue;
            const age = this.#now() - stat.mtimeMs;
            // One that is no request of this app, or whose upload is over
            const old = name === REQUEST ? this.#upload?.phase !== 'requested' && age >= TAKE_BACK_MS
                : idIn(name) === null || idIn(name) !== this.#upload?.id ? start || age >= IDLE_MS : false;
            if (old) this.unlink(path);
        }
    }

    #statOf(path: string): Stats | null {
        try {
            return lstatSync(path);
        } catch {
            return null;
        }
    }
}
