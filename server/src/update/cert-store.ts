// The local CA's folder, /var/lib/itemlogistics-update/ca/ (root 0700; docs/offline-updates.md, sections 4.1 and 7.2,
// docs/https-local-ca.md). Beside the data folder, not in it: the service user owns the data folder and could swap a
// folder there for a link. Every file is created new with O_EXCL|O_NOFOLLOW and read with O_NOFOLLOW; the folder and
// its parent must be real folders of root (the user running the tool), closed to everybody else.
//
//   ca.key                   the CA's private key (PKCS#8 PEM, 0600)
//   ca.crt, ca.pem           the CA certificate (DER and PEM)
//   ca.json                  what init was given: site, domains, criticality of the name constraints (written once)
//   ca-<n>/                  the same four files of CA n (2, 3, ...), made by rollover
//   state.json               the CA that issues, one that waits for rollover --activate, the last issued serial,
//                            the last time the tool ran and the last failed renewal (rewritten whole)
//   names.json               the DNS names approved at the terminal (cert-names.ts; 0600, rewritten whole)
//   issued/<serial>/         server.crt (PEM), server.key (PEM, 0600), https.pfx (0600, leaf + CA, no password)
//                            web: an empty file, only with a certificate that was asked for in the browser
import { createPrivateKey, X509Certificate, type KeyObject } from 'node:crypto';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createNew, errno, lstatOrNull, openForReading, readSmall, writeAtomic } from './files.ts';
import { liveHolder } from './lock.ts';
import { DOCS, type Layout } from './paths.ts';
import { readState } from './state.ts';

/** A refusal of the certificate tool: nothing was changed. */
export class CertRefused extends Error {}

export interface CaInfo {
    readonly format: 1;
    readonly site: string;
    readonly created: string;
    readonly domains: readonly string[];
    readonly critical: boolean;
    readonly serial: string;
    readonly fingerprint: string;
}

export interface CaState {
    readonly format: 1;
    readonly lastIssued: string | null;
    /** The certificate this tool put into the app last; missing on a server from before, or when it never did. */
    readonly inUse?: string;
    readonly lastSeen: string;
    /** The CA that issues: 1 is the folder itself, n > 1 the folder ca-<n>/. Missing: 1. */
    readonly active?: number;
    /** A CA made by rollover that waits for rollover --activate; null or missing: none. */
    readonly next?: number | null;
    /** The last renewal that failed, until one succeeds or there is nothing left to renew. */
    readonly renewFailed?: { readonly at: string; readonly message: string } | null;
    /** The last night that left a due certificate alone because the app does not use it, and why (its HTTPS settings). */
    readonly notUsed?: { readonly at: string; readonly why: string } | null;
}

export interface CaPaths {
    readonly dir: string;
    /** The CA's number: 1 for the files in dir, n for those in dir/ca-<n>/. */
    readonly generation: number;
    /** Where this CA's key, certificate and ca.json lie. */
    readonly own: string;
    readonly key: string;
    readonly crt: string;
    readonly pem: string;
    readonly info: string;
    readonly state: string;
    /** The approved names (cert-names.ts). */
    readonly names: string;
    readonly issued: string;
    serial(serial: string): string;
}

export const SERIAL = /^[0-9a-f]{32}$/;
/** The empty file in issued/<serial>/ that marks a certificate asked for in the browser: nobody at the terminal approved its names. */
export const WEB_MARK = 'web';

export function caPaths(l: Layout, generation = 1): CaPaths {
    if (!Number.isSafeInteger(generation) || generation < 1) throw new CertRefused(`not a CA number: ${generation}`);
    const dir = l.ca;
    const own = generation === 1 ? dir : join(dir, `ca-${generation}`);
    return {
        dir, generation, own, key: join(own, 'ca.key'), crt: join(own, 'ca.crt'), pem: join(own, 'ca.pem'), info: join(own, 'ca.json'),
        state: join(dir, 'state.json'), names: join(dir, 'names.json'), issued: join(dir, 'issued'),
        serial: (serial) => {
            if (!SERIAL.test(serial)) throw new CertRefused(`not a serial of this tool: ${serial}`);
            return join(dir, 'issued', serial);
        },
    };
}

const uid = (): number => process.getuid?.() ?? 0;

/**
 * Checks that path is a real folder (no link) owned by the user running the tool, closed to everybody else (closed
 * to writing only, for the parent); creates a missing one with mode 0700 when asked.
 */
export async function checkFolder(path: string, { create = false, parent = false } = {}): Promise<void> {
    let stat = await lstatOrNull(path);
    if (stat === null && create) {
        await mkdir(path, { mode: 0o700 }).catch((error: unknown) => {
            if (errno(error) !== 'EEXIST') throw error;
        });
        stat = await lstatOrNull(path);
    }
    if (stat === null) {
        throw new CertRefused(parent
            ? `${path} is missing: is ItemLogistics installed (app/system/install.sh)?`
            : `${path} is missing: no local CA here (sudo itemlogistics-cert init makes one)`);
    }
    if (stat.isSymbolicLink()) throw new CertRefused(`${path} is a symbolic link; it is not followed`);
    if (!stat.isDirectory()) throw new CertRefused(`${path} is not a folder`);
    if (stat.uid !== uid()) throw new CertRefused(`${path} belongs to the user ${stat.uid}, not root`);
    if ((stat.mode & (parent ? 0o022 : 0o077)) !== 0) {
        throw new CertRefused(`${path} has the mode ${(stat.mode & 0o777).toString(8)}; it must be ${parent ? 'root 0755' : 'root 0700'}`);
    }
}

/** The CA folder and its parent, checked; created when asked (init). With a generation > 1, that CA's folder too. */
export async function caFolder(l: Layout, create = false, generation = 1): Promise<CaPaths> {
    await checkFolder(l.updateDir, { parent: true });
    const paths = caPaths(l, generation);
    await checkFolder(paths.dir, { create });
    if (generation > 1) await checkFolder(paths.own, { create });
    return paths;
}

/** The numbers of the CAs in the folder: 1 when ca.json is there, n for each ca-<n>/ (no link). */
export async function generations(l: Layout): Promise<number[]> {
    const found: number[] = [];
    if (await lstatOrNull(caPaths(l).info)) found.push(1);
    for (const name of await readdir(l.ca).catch(() => [] as string[])) {
        const m = name.match(/^ca-([1-9]\d{0,3})$/);
        if (m && Number(m[1]) > 1 && (await lstatOrNull(join(l.ca, name)))?.isDirectory()) found.push(Number(m[1]));
    }
    return found.sort((a, b) => a - b);
}

/** Writes a new file whole (never over one that exists, never through a link) and syncs it. */
export async function writeNew(path: string, content: string | Buffer, mode: number): Promise<void> {
    let handle;
    try {
        handle = await createNew(path, mode);
    } catch (error) {
        if (errno(error) === 'EEXIST') throw new CertRefused(`${path} exists already; it is not overwritten`);
        if (errno(error) === 'ELOOP') throw new CertRefused(`${path} is a symbolic link; it is not followed`);
        throw error;
    }
    try {
        await handle.writeFile(content);
        await handle.sync();
    } finally {
        await handle.close();
    }
}

/** Reads a file of the CA folder; null when it is not there. Never through a link. */
export async function readCaFile(path: string): Promise<string | null> {
    try {
        return await readSmall(path);
    } catch (error) {
        if (errno(error) === 'ELOOP') throw new CertRefused(`${path} is a symbolic link; it is not followed`);
        throw error;
    }
}

/** Reads a regular file whole (at most max bytes), never through a link; refuses a missing one. */
export async function readBytes(path: string, max = 1024 * 1024): Promise<Buffer> {
    try {
        const { handle, stat } = await openForReading(path);
        try {
            if (stat.size > max) throw new CertRefused(`${path} is bigger than ${max} bytes`);
            return await handle.readFile();
        } finally {
            await handle.close();
        }
    } catch (error) {
        if (errno(error) === 'ENOENT') throw new CertRefused(`${path}: no such file`);
        if (errno(error) === 'ELOOP') throw new CertRefused(`${path} is a symbolic link; it is not followed`);
        if (error instanceof CertRefused) throw error;
        throw new CertRefused(`${path}: ${(error as Error).message}`);
    }
}

/** The certificate of a PEM file: the DER bytes of its one CERTIFICATE block. */
export function pemBody(text: string, label = 'CERTIFICATE'): Buffer {
    const m = text.match(new RegExp(`^-----BEGIN ${label}-----\\n([A-Za-z0-9+/=\\n]+)-----END ${label}-----\\n$`));
    if (!m) throw new CertRefused(`not one PEM ${label} block`);
    return Buffer.from(m[1]!.replace(/\n/g, ''), 'base64');
}

export interface Ca {
    readonly paths: CaPaths;
    readonly generation: number;
    readonly info: CaInfo;
    readonly state: CaState;
    readonly cert: Buffer;
    /** Loaded only when asked (issue). */
    readonly key?: KeyObject;
}

/** The tool's state.json in the CA folder dir; a fresh one when it is missing. */
export async function readCaState(dir: string, fallbackSeen: string): Promise<CaState> {
    const state = JSON.parse((await readCaFile(join(dir, 'state.json'))) ?? 'null') as CaState | null;
    return state ?? { format: 1, lastIssued: null, lastSeen: fallbackSeen };
}

/**
 * A local CA: the one that issues (state.json's active), or the one numbered. Refuses when there is none or an init
 * did not finish.
 */
export async function loadCa(l: Layout, { withKey = false, generation }: { withKey?: boolean; generation?: number } = {}): Promise<Ca> {
    const top = await caFolder(l);
    const stateText = await readCaFile(top.state);
    const saved = JSON.parse(stateText ?? 'null') as CaState | null;
    const number = generation ?? saved?.active ?? 1;
    const paths = number === 1 ? top : await caFolder(l, false, number);
    const infoText = await readCaFile(paths.info);
    if (infoText === null) {
        if (number > 1) throw new CertRefused(`CA ${number} is not complete (${paths.info} is missing)`);
        if (await lstatOrNull(paths.key)) {
            throw new CertRefused(`${paths.dir} holds a CA key but no ca.json: an init did not finish; `
                + `move the folder's files aside and run sudo itemlogistics-cert init again (docs/https-local-ca.md at ${DOCS})`);
        }
        throw new CertRefused('no local CA here: sudo itemlogistics-cert init makes one');
    }
    const info = JSON.parse(infoText) as CaInfo;
    const state = saved;
    const pemText = await readCaFile(paths.pem);
    if (pemText === null) throw new CertRefused(`${paths.pem} is missing`);
    const cert = pemBody(pemText);
    let key: KeyObject | undefined;
    if (withKey) {
        const keyText = await readCaFile(paths.key);
        if (keyText === null) throw new CertRefused(`${paths.key} is missing`);
        key = createPrivateKey(keyText);
    }
    return { paths, generation: number, info, state: state ?? { format: 1, lastIssued: null, lastSeen: info.created }, cert, key };
}

/** Every CA of the folder (the one that issues, older ones, one that waits), to find the issuer of a certificate. */
export async function loadAllCas(l: Layout): Promise<Ca[]> {
    const out: Ca[] = [];
    for (const n of await generations(l)) {
        // A CA folder that a cut-off rollover left without its ca.json issued nothing: left out.
        const ca = await loadCa(l, { generation: n }).catch((error: unknown) => {
            if (n > 1 && error instanceof CertRefused) return null;
            throw error;
        });
        if (ca) out.push(ca);
    }
    return out;
}

/** The CA of the folder that issued cert (checkIssued and its signature), or null. */
export function issuerAmong(cert: Buffer, cas: readonly Ca[]): Ca | null {
    const leaf = new X509Certificate(cert);
    for (const ca of cas) {
        const x = new X509Certificate(ca.cert);
        if (leaf.checkIssued(x) && leaf.verify(x.publicKey)) return ca;
    }
    return null;
}

export async function writeCaState(paths: CaPaths, state: CaState): Promise<void> {
    await writeAtomic(paths.state, `${JSON.stringify(state, null, 2)}\n`, 0o600);
}

/** Folders of the CA change only while no update runs or is open (it backs ca/ up and puts it back). */
export async function refuseWhileUpdating(l: Layout): Promise<void> {
    const holder = await liveHolder(l);
    if (holder) throw new CertRefused(`itemlogistics-update ${holder.command} runs (process ${holder.pid}); try again when it is done`);
    const open = await readState(l);
    if (open) throw new CertRefused(`an update run is open (${open.command} ${open.from} -> ${open.to}); run sudo itemlogistics-update resume first`);
}
