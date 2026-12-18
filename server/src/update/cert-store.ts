// The local CA's folder, /var/lib/itemlogistics-update/ca/ (root 0700; docs/offline-updates.md, sections 4.1 and 7.2,
// docs/https-local-ca.md). Beside the data folder, not in it: the service user owns the data folder and could swap a
// folder there for a link. Every file is created new with O_EXCL|O_NOFOLLOW and read with O_NOFOLLOW; the folder and
// its parent must be real folders of root (the user running the tool), closed to everybody else.
//
//   ca.key                   the CA's private key (PKCS#8 PEM, 0600)
//   ca.crt, ca.pem           the CA certificate (DER and PEM)
//   ca.json                  what init was given: site, domains, criticality of the name constraints (written once)
//   state.json               the last issued serial and the last time the tool ran (rewritten whole)
//   issued/<serial>/         server.crt (PEM), server.key (PEM, 0600), https.pfx (0600, leaf + CA, no password)
import { createPrivateKey, type KeyObject } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createNew, errno, lstatOrNull, readSmall, writeAtomic } from './files.ts';
import { liveHolder } from './lock.ts';
import type { Layout } from './paths.ts';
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
    readonly lastSeen: string;
}

export interface CaPaths {
    readonly dir: string;
    readonly key: string;
    readonly crt: string;
    readonly pem: string;
    readonly info: string;
    readonly state: string;
    readonly issued: string;
    serial(serial: string): string;
}

export const SERIAL = /^[0-9a-f]{32}$/;

export function caPaths(l: Layout): CaPaths {
    const dir = l.ca;
    return {
        dir, key: join(dir, 'ca.key'), crt: join(dir, 'ca.crt'), pem: join(dir, 'ca.pem'), info: join(dir, 'ca.json'),
        state: join(dir, 'state.json'), issued: join(dir, 'issued'),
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

/** The CA folder and its parent, checked; created when asked (init). */
export async function caFolder(l: Layout, create = false): Promise<CaPaths> {
    await checkFolder(l.updateDir, { parent: true });
    const paths = caPaths(l);
    await checkFolder(paths.dir, { create });
    return paths;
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
async function readFile(path: string): Promise<string | null> {
    try {
        return await readSmall(path);
    } catch (error) {
        if (errno(error) === 'ELOOP') throw new CertRefused(`${path} is a symbolic link; it is not followed`);
        throw error;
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
    readonly info: CaInfo;
    readonly state: CaState;
    readonly cert: Buffer;
    /** Loaded only when asked (issue). */
    readonly key?: KeyObject;
}

/** The local CA; refuses when there is none or an init did not finish. */
export async function loadCa(l: Layout, { withKey = false } = {}): Promise<Ca> {
    const paths = await caFolder(l);
    const infoText = await readFile(paths.info);
    if (infoText === null) {
        if (await lstatOrNull(paths.key)) {
            throw new CertRefused(`${paths.dir} holds a CA key but no ca.json: an init did not finish; `
                + 'move the folder\'s files aside and run init again (docs/https-local-ca.md)');
        }
        throw new CertRefused('no local CA here: sudo itemlogistics-cert init makes one');
    }
    const info = JSON.parse(infoText) as CaInfo;
    const state = JSON.parse((await readFile(paths.state)) ?? 'null') as CaState | null;
    const pemText = await readFile(paths.pem);
    if (pemText === null) throw new CertRefused(`${paths.pem} is missing`);
    const cert = pemBody(pemText);
    let key: KeyObject | undefined;
    if (withKey) {
        const keyText = await readFile(paths.key);
        if (keyText === null) throw new CertRefused(`${paths.key} is missing`);
        key = createPrivateKey(keyText);
    }
    return { paths, info, state: state ?? { format: 1, lastIssued: null, lastSeen: info.created }, cert, key };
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
